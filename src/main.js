import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { getAI, getGenerativeModel, GoogleAIBackend, ResponseModality } from "firebase/ai";
import { PRESETS } from "./presets.js";

const RECAPTCHA_SITE_KEY =
  localStorage.getItem("fenbrook_recaptcha_site_key") ||
  "6LckmjUuAAAAABjnxxTBeGkN6KHBfWDJsR3WDc2a";

let ai = null;

async function initFirebase() {
  const res = await fetch("/__/firebase/init.json");
  if (!res.ok) {
    throw new Error("Could not load Firebase Hosting config (/__/firebase/init.json)");
  }
  const firebaseConfig = await res.json();
  const app = initializeApp(firebaseConfig);
  if (RECAPTCHA_SITE_KEY) {
    initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY),
      isTokenAutoRefreshEnabled: true
    });
  }
  ai = getAI(app, { backend: new GoogleAIBackend() });
}

const STORAGE_KEY = "fenbrook_safety_chat_admin_v4";
const MODEL_NAME = "gemini-3.8-flash";

// DOM Elements
const messagesEl = document.getElementById("messages");
const userInputEl = document.getElementById("user-input");
const sendBtn = document.getElementById("send-btn");
const micBtn = document.getElementById("mic-btn");
const restartBtn = document.getElementById("restart-btn");
const exportBtn = document.getElementById("export-btn");
const turnPillEl = document.getElementById("turn-pill");
const personaTitleEl = document.getElementById("persona-title");
const personaSubtitleEl = document.getElementById("persona-subtitle");
const avatarBadgeEl = document.querySelector(".avatar-badge");
const avatarImgEl = document.getElementById("avatar-img");
const contextBannerEl = document.getElementById("context-banner");
const contextTextEl = document.getElementById("context-text");
const contextToggleBtn = document.getElementById("context-toggle-btn");

// Admin Panel & Mobile Menu Elements
const adminPanelEl = document.getElementById("admin-panel");
const adminToggleBtn = document.getElementById("admin-toggle-btn");
const adminCloseBtn = document.getElementById("admin-close-btn");
const mobileMenuBtn = document.getElementById("mobile-menu-btn");
const mobileMenuEl = document.getElementById("mobile-menu");
const mobileExportBtn = document.getElementById("mobile-export-btn");
const mobileRestartBtn = document.getElementById("mobile-restart-btn");
const mobileAdminBtn = document.getElementById("mobile-admin-btn");
const presetSelectEl = document.getElementById("preset-select");
const systemPromptInputEl = document.getElementById("system-prompt-input");
const applyRestartBtn = document.getElementById("apply-restart-btn");
const resetPresetBtn = document.getElementById("reset-preset-btn");
const adminStatusEl = document.getElementById("admin-status");

// State
const MAX_TURNS = 5;
const TEMPERATURE = 0.8;
let currentPresetId = "contractor";
let maxTurns = MAX_TURNS;
let temperature = TEMPERATURE;
let activePrompt = PRESETS.contractor.prompt;
let chatSession = null;
let modelTurnsCount = 0;
let transcript = [];
let latestEvaluation = "";
let isBusy = false;
let stopMicFn = () => {};

function stripMarkdown(text) {
  return text
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/_(.*?)_/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

function loadSavedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved.presetId && PRESETS[saved.presetId]) currentPresetId = saved.presetId;
    if (saved.prompt) activePrompt = saved.prompt;
  } catch {
    // Ignore storage errors
  }
}

function saveState() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        presetId: currentPresetId,
        prompt: activePrompt
      })
    );
  } catch {
    // Ignore storage errors
  }
}

function escapeHtml(str) {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function applyPresetUI(presetId) {
  const p = PRESETS[presetId] || PRESETS.contractor;
  personaTitleEl.textContent = p.title;
  personaSubtitleEl.textContent = p.subtitle;
  if (avatarImgEl) {
    avatarImgEl.src = p.avatar;
    avatarImgEl.alt = p.title;
  }
  avatarBadgeEl.style.background = p.avatarColor;
  if (contextTextEl) {
    contextTextEl.textContent = p.contextBanner.replace(/^Scenario:\s*/i, "");
  }
  if (contextBannerEl && contextToggleBtn) {
    contextBannerEl.classList.remove("collapsed");
    contextToggleBtn.textContent = "Hide";
    contextToggleBtn.setAttribute("aria-expanded", "true");
  }
  presetSelectEl.value = presetId;
  systemPromptInputEl.value = activePrompt;
}

function updateTurnPill() {
  const displayTurn = Math.min(modelTurnsCount, maxTurns);
  turnPillEl.textContent = `Turn ${displayTurn} / ${maxTurns}`;
}

let activeSpeakBtn = null;
let activeAudio = null;
let cachedVoices = [];

const TTS_VOICE_MAP = {
  contractor: "voice_51zbp2mw3jan",
  resident: "voice_6kgojgc8j7iu",
  voids: "voice_igwrgp0yw9d9",
  dave: "voice_cl875tbcy6oe",
  nigel: "voice_vfpii02q4y5h"
};

function refreshVoices() {
  if (!("speechSynthesis" in window)) return;
  const list = window.speechSynthesis.getVoices();
  if (list.length) {
    cachedVoices = list;
  }
}

if ("speechSynthesis" in window) {
  refreshVoices();
  window.speechSynthesis.addEventListener("voiceschanged", refreshVoices);
}

function pickPersonaVoice(presetId) {
  if (!("speechSynthesis" in window)) return { voice: null, pitch: 1, rate: 1 };
  const voices = cachedVoices.length ? cachedVoices : window.speechSynthesis.getVoices();

  const gbVoices = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith("en-gb"));
  const enVoices = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith("en"));
  const pool = gbVoices.length ? gbVoices : enVoices;

  const scoreVoice = (v, wantFemale) => {
    const n = v.name.toLowerCase();
    let score = 0;
    if (v.lang.toLowerCase() === "en-gb") score += 20;
    if (n.includes("google")) score += 30;
    if (n.includes("natural") || n.includes("enhanced") || n.includes("premium") || n.includes("neural")) score += 25;
    const femaleNames = ["female", "kate", "serena", "martha", "sonia", "libby", "hazel", "susan", "samantha", "karen", "moira", "fiona", "tessa", "stephanie", "emma", "amy"];
    const maleNames = ["male", "daniel", "oliver", "arthur", "ryan", "george", "james", "brian"];
    const isFemale = femaleNames.some((h) => n.includes(h));
    const isMale = maleNames.some((h) => n.includes(h));
    if (wantFemale && isFemale) score += 50;
    if (wantFemale && isMale) score -= 50;
    if (!wantFemale && isMale) score += 50;
    if (!wantFemale && isFemale) score -= 50;
    return score;
  };

  if (presetId === "voids") {
    const sorted = [...pool].sort((a, b) => scoreVoice(b, false) - scoreVoice(a, false));
    return { voice: sorted[0] || null, pitch: 0.96, rate: 0.97 };
  }
  if (presetId === "resident") {
    const sorted = [...pool].sort((a, b) => scoreVoice(b, true) - scoreVoice(a, true));
    return { voice: sorted[0] || null, pitch: 0.94, rate: 0.96 };
  }
  const sorted = [...pool].sort((a, b) => scoreVoice(b, true) - scoreVoice(a, true));
  return { voice: sorted[0] || null, pitch: 1.02, rate: 1.0 };
}

function stopSpeaking() {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.currentTime = 0;
    activeAudio = null;
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  if (activeSpeakBtn) {
    activeSpeakBtn.classList.remove("speaking");
    activeSpeakBtn.disabled = false;
    activeSpeakBtn.setAttribute("aria-label", "Read aloud");
    activeSpeakBtn.title = "Read aloud";
    activeSpeakBtn = null;
  }
}

function pcmBase64ToWavUrl(base64Pcm, sampleRate = 24000) {
  const bin = atob(base64Pcm);
  const pcmLen = bin.length;
  const buf = new ArrayBuffer(44 + pcmLen);
  const view = new DataView(buf);
  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcmLen, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, pcmLen, true);
  for (let i = 0; i < pcmLen; i++) {
    view.setUint8(44 + i, bin.charCodeAt(i));
  }
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}

const TTS_STYLE_MAP = {
  contractor: "warm, approachable, straight-talking British colleague over coffee",
  resident: "direct, polite, grounded British resident",
  voids: "calm, practical, supportive British housing specialist",
  dave: "warm, friendly Geordie Tyneside conversational tone",
  nigel: "eccentric, enthusiastic British mad scientist tone"
};

async function generateGeminiTtsUrl(text, presetId) {
  const voiceId = TTS_VOICE_MAP[presetId] || TTS_VOICE_MAP.contractor;
  const style = TTS_STYLE_MAP[presetId] || "warm, natural British conversational tone";
  const res = await fetch("/api/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, voiceId, style })
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody?.error || `TTS HTTP ${res.status}`);
  }
  const { mimeType, data } = await res.json();
  if (!data) throw new Error("No audio returned");
  const mime = (mimeType || "audio/wav").toLowerCase();
  if (mime.includes("wav") || mime.includes("mp3") || mime.includes("ogg")) {
    return `data:${mimeType || "audio/wav"};base64,${data}`;
  }
  const rateMatch = mime.match(/rate=(\d+)/);
  return pcmBase64ToWavUrl(data, rateMatch ? Number(rateMatch[1]) : 24000);
}

function prefetchTts(text, btn, presetId) {
  if (!btn || btn._audioUrl || btn._ttsPromise) return;
  btn._ttsPromise = generateGeminiTtsUrl(text, presetId)
    .then((url) => {
      btn._audioUrl = url;
      return url;
    })
    .catch((err) => {
      btn._ttsPromise = null;
      throw err;
    });
}

async function toggleSpeak(text, btn, presetId) {
  const wasSame = activeSpeakBtn === btn;
  stopSpeaking();
  if (wasSame) return;

  activeSpeakBtn = btn;
  btn.classList.add("speaking");
  btn.setAttribute("aria-label", "Stop reading");
  btn.title = "Preparing voice...";

  try {
    if (!btn._audioUrl) {
      btn.disabled = true;
      btn._audioUrl = await (btn._ttsPromise || generateGeminiTtsUrl(text, presetId));
      btn.disabled = false;
    }
    if (activeSpeakBtn !== btn) return;
    btn.title = "Stop reading";
    activeAudio = new Audio(btn._audioUrl);
    activeAudio.onended = () => stopSpeaking();
    activeAudio.onerror = () => stopSpeaking();
    await activeAudio.play();
  } catch (err) {
    console.warn("Gemini TTS fallback to browser speech:", err);
    btn.disabled = false;
    if (!("speechSynthesis" in window) || activeSpeakBtn !== btn) {
      stopSpeaking();
      return;
    }
    btn.title = "Stop reading";
    const utterance = new SpeechSynthesisUtterance(text);
    const { voice, pitch, rate } = pickPersonaVoice(presetId);
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || "en-GB";
    utterance.pitch = pitch;
    utterance.rate = rate;
    utterance.onend = () => stopSpeaking();
    utterance.onerror = () => stopSpeaking();
    window.speechSynthesis.speak(utterance);
  }
}

function appendMessage(role, text) {
  const div = document.createElement("div");
  let bodyEl = null;
  let speakBtnEl = null;
  if (role === "system") {
    div.className = "msg msg-system";
    div.textContent = text;
  } else {
    const isModel = role === "model";
    const p = PRESETS[currentPresetId] || PRESETS.contractor;
    const label = isModel ? p.title.split(" — ")[0] : "Housing Officer (You)";
    const cleanText = isModel ? stripMarkdown(text) : text;
    div.className = `msg ${isModel ? "msg-model" : "msg-user"}`;

    const header = document.createElement("div");
    header.className = "msg-header";
    if (isModel && p.avatar) {
      const img = document.createElement("img");
      img.className = "msg-avatar";
      img.src = p.avatar;
      img.alt = label;
      header.appendChild(img);
    }
    const meta = document.createElement("div");
    meta.className = "msg-meta";
    meta.style.marginBottom = "0";
    meta.textContent = label;
    header.appendChild(meta);

    bodyEl = document.createElement("div");
    bodyEl.textContent = cleanText;
    div.appendChild(header);
    div.appendChild(bodyEl);

    if (isModel) {
      const footer = document.createElement("div");
      footer.className = "msg-footer";
      speakBtnEl = document.createElement("button");
      speakBtnEl.type = "button";
      speakBtnEl.className = "speak-btn";
      speakBtnEl.title = "Read aloud";
      speakBtnEl.setAttribute("aria-label", "Read aloud");
      speakBtnEl.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`;
      const presetSnapshot = currentPresetId;
      speakBtnEl.addEventListener("click", () =>
        toggleSpeak(bodyEl.textContent, speakBtnEl, presetSnapshot)
      );
      footer.appendChild(speakBtnEl);
      div.appendChild(footer);
    }
  }
  messagesEl.appendChild(div);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return { div, bodyEl, speakBtnEl };
}

function setBusy(busy) {
  isBusy = busy;
  sendBtn.disabled = busy;
  userInputEl.disabled = busy;
  restartBtn.disabled = busy;
  applyRestartBtn.disabled = busy;
  sendBtn.textContent = busy ? "..." : "Send";
}

async function streamModelTurn(promptText) {
  const msgNodes = appendMessage("model", "");
  msgNodes.bodyEl.innerHTML = `<span class="typing-dots" aria-label="Typing"><span></span><span></span><span></span></span>`;
  let rawText = "";
  const streamRes = await chatSession.sendMessageStream(promptText);
  for await (const chunk of streamRes.stream) {
    rawText += chunk.text();
    if (rawText.trim()) {
      msgNodes.bodyEl.textContent = stripMarkdown(rawText);
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }
  const finalReply = stripMarkdown(rawText);
  msgNodes.bodyEl.textContent = finalReply;
  if (msgNodes.speakBtnEl && finalReply) {
    prefetchTts(finalReply, msgNodes.speakBtnEl, currentPresetId);
  }
  return finalReply;
}

async function startNewChat() {
  if (isBusy) return;
  stopMicFn();
  stopSpeaking();
  messagesEl.innerHTML = "";
  transcript = [];
  latestEvaluation = "";
  modelTurnsCount = 0;
  updateTurnPill();
  setBusy(true);

  const turnInstruction = `${activePrompt}\n\n[PACING OVERRIDE: Target ${maxTurns} total persona turns. Track turns carefully and wrap up on Turn ${maxTurns} by asking the learner for their main takeaway. Respond in plain text only without markdown.]`;

  try {
    const model = getGenerativeModel(ai, {
      model: MODEL_NAME,
      systemInstruction: turnInstruction,
      generationConfig: {
        temperature,
        maxOutputTokens: 2048
      }
    });

    chatSession = model.startChat({ history: [] });

    const reply = await streamModelTurn(
      "Begin now with Turn 1 only (2–4 sentences), then stop and wait for my reply."
    );
    modelTurnsCount = 1;
    updateTurnPill();
    transcript.push({ role: "model", text: reply });
  } catch (err) {
    appendMessage(
      "system",
      `Could not reach Gemini (${err?.message || "unknown error"}).`
    );
  } finally {
    setBusy(false);
    userInputEl.focus();
  }
}

async function handleSend() {
  stopMicFn();
  const text = userInputEl.value.trim();
  if (!text || isBusy || !chatSession) return;

  userInputEl.value = "";
  appendMessage("user", text);
  transcript.push({ role: "user", text });
  setBusy(true);

  const nextTurn = modelTurnsCount + 1;
  const promptNote =
    nextTurn >= maxTurns
      ? `${text}\n\n[SYSTEM NOTE: This is your final turn (Turn ${nextTurn} of ${maxTurns}). Wrap up warmly and ask the officer to summarise what they are taking away.]`
      : text;

  try {
    const reply = await streamModelTurn(promptNote);
    modelTurnsCount = nextTurn;
    updateTurnPill();
    transcript.push({ role: "model", text: reply });

    if (modelTurnsCount >= maxTurns) {
      await runEvaluation();
    }
  } catch (err) {
    appendMessage("system", `Error: ${err?.message || "Failed to send message."}`);
  } finally {
    setBusy(false);
    if (modelTurnsCount < maxTurns) {
      userInputEl.focus();
    }
  }
}

async function runEvaluation() {
  const p = PRESETS[currentPresetId] || PRESETS.contractor;
  const personaName = p.title.split(" — ")[0];
  const convoText = transcript
    .map((item) => `${item.role === "model" ? personaName : "Housing Officer"}: ${item.text}`)
    .join("\n\n");

  const evalStatus = appendMessage("system", "Reviewing your conversation against the criteria...").div;
  try {
    const evalModel = getGenerativeModel(ai, {
      model: MODEL_NAME,
      generationConfig: {
        temperature: 0.4,
        maxOutputTokens: 2048
      }
    });

    const evalPrompt = `You are a supportive, plain-speaking UK social housing learning coach. Review the Housing Officer's replies in the conversation below against the regulatory criteria (Building Safety Act 2022, PAS 8673, Competence and Conduct Standard, and SKEB Behaviour) and the Conversation Goal set out in the prompt.

PROMPT USED FOR THIS SESSION:
${activePrompt}

CONVERSATION TRANSCRIPT:
${convoText}

Write a short, constructive evaluation in plain text only (NO markdown symbols like # or **). Keep it under 180 words and use these three short sections:
1. Regulatory & SKEB Standards: How well their replies showed competence and safe behaviour under real pressure.
2. Meeting the Reflection Goal: What they spotted or articulated well, referencing what they actually said.
3. Practical Advice for Next Time: 1 or 2 concrete, grounded tips they can use on the job.`;

    const result = await evalModel.generateContent(evalPrompt);
    evalStatus.remove();
    latestEvaluation = stripMarkdown(result.response.text());

    const card = document.createElement("div");
    card.className = "eval-card";
    const title = document.createElement("div");
    title.className = "eval-card-title";
    title.textContent = "End-of-Chat Evaluation & Coaching Notes";
    const body = document.createElement("div");
    body.textContent = latestEvaluation;
    card.appendChild(title);
    card.appendChild(body);
    messagesEl.appendChild(card);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  } catch (err) {
    evalStatus.remove();
    appendMessage("system", `Could not generate evaluation (${err?.message || "unknown error"}).`);
  }
}

function exportTranscript() {
  const p = PRESETS[currentPresetId] || PRESETS.contractor;
  const personaName = p.title.split(" — ")[0];
  const lines = [
    `# Reflective Practice Transcript — ${p.title}`,
    "",
    `**Context:** ${p.contextBanner.replace(/^Scenario:\s*/i, "")}`,
    "",
    "---",
    ""
  ];
  for (const item of transcript) {
    const speaker = item.role === "model" ? personaName : "Housing Officer";
    lines.push(`**${speaker}:**  `);
    lines.push(item.text);
    lines.push("");
  }
  if (latestEvaluation) {
    lines.push("---", "", "## End-of-Chat Evaluation & Coaching Notes", "", latestEvaluation, "");
  }
  const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `reflective-chat-${currentPresetId}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

// Voice-to-text (Web Speech API)
function setupMic() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    micBtn.style.display = "none";
    return;
  }
  const recognition = new SpeechRecognition();
  recognition.lang = "en-GB";
  recognition.continuous = true;
  recognition.interimResults = true;
  let listening = false;
  let baseText = "";
  let finalTranscript = "";

  micBtn.addEventListener("click", () => {
    if (listening) {
      recognition.stop();
      return;
    }
    baseText = userInputEl.value.trim();
    finalTranscript = "";
    listening = true;
    micBtn.classList.add("listening");
    micBtn.textContent = "Stop";
    recognition.start();
  });

  recognition.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const chunk = e.results[i][0]?.transcript || "";
      if (e.results[i].isFinal) {
        finalTranscript += (finalTranscript ? " " : "") + chunk.trim();
      } else {
        interim += chunk;
      }
    }
    userInputEl.value = [baseText, finalTranscript.trim(), interim.trim()]
      .filter(Boolean)
      .join(" ");
  };

  const resetMic = () => {
    listening = false;
    micBtn.classList.remove("listening");
    micBtn.textContent = "Mic";
  };
  stopMicFn = () => {
    if (listening) {
      try {
        recognition.stop();
      } catch {
        // Ignore if already stopped
      }
      resetMic();
    }
  };
  recognition.onend = resetMic;
  recognition.onerror = resetMic;
}

// Event Listeners
sendBtn.addEventListener("click", handleSend);
userInputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    handleSend();
  }
});

restartBtn.addEventListener("click", startNewChat);
exportBtn.addEventListener("click", exportTranscript);

contextToggleBtn?.addEventListener("click", () => {
  const isCollapsed = contextBannerEl.classList.toggle("collapsed");
  contextToggleBtn.textContent = isCollapsed ? "Show" : "Hide";
  contextToggleBtn.setAttribute("aria-expanded", String(!isCollapsed));
});

mobileMenuBtn?.addEventListener("click", () => {
  mobileMenuEl?.classList.toggle("hidden");
});
mobileExportBtn?.addEventListener("click", () => {
  mobileMenuEl?.classList.add("hidden");
  exportTranscript();
});
mobileRestartBtn?.addEventListener("click", () => {
  mobileMenuEl?.classList.add("hidden");
  startNewChat();
});
mobileAdminBtn?.addEventListener("click", () => {
  mobileMenuEl?.classList.add("hidden");
  adminPanelEl.classList.remove("hidden");
});

adminToggleBtn.addEventListener("click", () => {
  adminPanelEl.classList.toggle("hidden");
});
adminCloseBtn.addEventListener("click", () => {
  adminPanelEl.classList.add("hidden");
});

presetSelectEl.addEventListener("change", () => {
  const nextId = presetSelectEl.value;
  if (PRESETS[nextId]) {
    currentPresetId = nextId;
    activePrompt = PRESETS[nextId].prompt;
    systemPromptInputEl.value = activePrompt;
    adminStatusEl.textContent = "Preset loaded — click 'Apply Prompt & Restart Chat' to switch.";
  }
});

applyRestartBtn.addEventListener("click", () => {
  activePrompt = systemPromptInputEl.value.trim() || PRESETS[currentPresetId].prompt;
  maxTurns = MAX_TURNS;
  temperature = TEMPERATURE;
  saveState();
  applyPresetUI(currentPresetId);
  adminStatusEl.textContent = "Prompt applied and chat restarted.";
  startNewChat();
});

resetPresetBtn.addEventListener("click", () => {
  activePrompt = PRESETS[currentPresetId].prompt;
  maxTurns = MAX_TURNS;
  temperature = TEMPERATURE;
  saveState();
  applyPresetUI(currentPresetId);
  adminStatusEl.textContent = "Reset to default preset.";
});

// Route elements
const chatViewEl = document.getElementById("chat-view");
const voiceViewEl = document.getElementById("voice-view");
const voiceAvatarImgEl = document.getElementById("voice-avatar-img");
const voicePersonaSelectEl = document.getElementById("voice-persona-select");
const voiceTextInputEl = document.getElementById("voice-text-input");
const voiceSendBtnEl = document.getElementById("voice-send-btn");
const voiceStatusEl = document.getElementById("voice-status");
const voiceAudioPlayerEl = document.getElementById("voice-audio-player");

function setupVoiceRoute() {
  chatViewEl?.classList.add("hidden");
  voiceViewEl?.classList.remove("hidden");

  const updateVoiceAvatar = () => {
    const p = PRESETS[voicePersonaSelectEl.value] || PRESETS.contractor;
    if (voiceAvatarImgEl) {
      voiceAvatarImgEl.src = p.avatar;
      voiceAvatarImgEl.alt = p.title;
    }
  };
  voicePersonaSelectEl?.addEventListener("change", updateVoiceAvatar);
  updateVoiceAvatar();

  const handleVoiceSend = async () => {
    const text = voiceTextInputEl?.value.trim();
    if (!text) return;
    const presetId = voicePersonaSelectEl?.value || "contractor";
    voiceSendBtnEl.disabled = true;
    voiceSendBtnEl.textContent = "Generating...";
    voiceStatusEl.textContent = "Generating audio...";

    try {
      const url = await generateGeminiTtsUrl(text, presetId);
      voiceAudioPlayerEl.src = url;
      voiceAudioPlayerEl.classList.remove("hidden");
      voiceStatusEl.textContent = "Playing";
      await voiceAudioPlayerEl.play();
    } catch (err) {
      voiceStatusEl.textContent = `Error: ${err?.message || "Failed to generate audio"}`;
    } finally {
      voiceSendBtnEl.disabled = false;
      voiceSendBtnEl.textContent = "Send";
    }
  };

  voiceSendBtnEl?.addEventListener("click", handleVoiceSend);
  voiceTextInputEl?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleVoiceSend();
    }
  });
}

// Boot
const isVoiceRoute = window.location.pathname.replace(/\/+$/, "") === "/voice";
if (isVoiceRoute) {
  setupVoiceRoute();
} else {
  loadSavedState();
  applyPresetUI(currentPresetId);
  setupMic();
  initFirebase()
    .then(() => startNewChat())
    .catch((err) => {
      appendMessage("system", err?.message || "Failed to initialize Firebase.");
    });
}
