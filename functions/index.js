const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");

const geminiApiKey = defineSecret("GEMINI_API_KEY");

exports.tts = onRequest(
  {
    secrets: [geminiApiKey],
    cors: true,
    region: "us-central1"
  },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).json({ error: "Method not allowed" });
      return;
    }

    const { text, voiceId, style } = req.body || {};
    if (!text || typeof text !== "string" || !voiceId) {
      res.status(400).json({ error: "Missing text or voiceId" });
      return;
    }

    try {
      const apiRes = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": geminiApiKey.value(),
            "Api-Revision": "2026-05-20"
          },
          body: JSON.stringify({
            model: "gemini-3.8-flash-lite-tts",
            input: [
              {
                type: "user_input",
                content: [
                  {
                    type: "text",
                    text: text.slice(0, 2000),
                    annotations: [
                      {
                        type: "speech_metadata",
                        style: style || "warm, natural British conversational tone"
                      }
                    ]
                  }
                ]
              }
            ],
            response_format: { type: "audio" },
            generation_config: {
              speech_config: [{ voice: voiceId }]
            }
          })
        }
      );

      const payload = await apiRes.json();
      if (!apiRes.ok) {
        console.error("Gemini TTS API error:", apiRes.status, JSON.stringify(payload));
        res.status(apiRes.status).json({ error: payload?.error?.message || "TTS API error" });
        return;
      }

      // Extract audio from Interactions API response (output_audio or steps[].content[])
      let audioData = payload?.output_audio?.data || null;
      let mimeType = payload?.output_audio?.mime_type || "audio/wav";

      if (!audioData && Array.isArray(payload?.steps)) {
        for (const step of payload.steps) {
          for (const part of step?.content || []) {
            if (part?.type === "audio" && part?.data) {
              audioData = part.data;
              mimeType = part.mime_type || mimeType;
              break;
            }
          }
          if (audioData) break;
        }
      }

      if (!audioData && Array.isArray(payload?.outputs)) {
        for (const out of payload.outputs) {
          if (out?.type === "audio" && out?.data) {
            audioData = out.data;
            mimeType = out.mime_type || mimeType;
            break;
          }
        }
      }

      if (!audioData) {
        console.error("No audio in Gemini TTS response:", JSON.stringify(payload).slice(0, 500));
        res.status(502).json({ error: "No audio returned by Gemini TTS" });
        return;
      }

      res.json({ mimeType, data: audioData });
    } catch (err) {
      console.error("TTS proxy failure:", err);
      res.status(500).json({ error: err?.message || "Internal server error" });
    }
  }
);
