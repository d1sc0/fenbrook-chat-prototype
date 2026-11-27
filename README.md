# Fenbrook Building Safety — Reflective Practice Chat

A lightweight web prototype demonstrating AI-powered reflective practice conversations for UK social housing staff, created as part of a **PGDip Learning Design university project** (a fictional Level 4 Building Safety Competence microcredential brief for Westbridge University and Fenbrook Housing Association, rather than a live or accredited statutory compliance tool).

**Live Prototype:** https://fenbrook-safety-chat.web.app

## What It Does

* **Three Workplace Scenarios:**
  * **Hannah Gallagher (Senior Housing Officer):** Contractor pushback at 4:30 pm over fire door gap tolerances and self-closer snagging.
  * **Carol Evans (Residents' Safety Panel Rep):** Plain-English transparency when a resident challenges monthly safety records.
  * **Martin Fletcher (Void & Water Safety Lead):** Lettings pressure to hand over empty-flat keys before ACOP L8 Legionella checks are finished.
* **Bounded 5-Turn Conversations:** Uses `gemini-3.8-flash` via Firebase AI Logic with live response streaming and typing indicators.
* **End-of-Chat Coaching Evaluation:** Automatically reviews the learner's replies against UK building safety expectations (Building Safety Act 2022, PAS 8673, Competence & Conduct Standard, and SKEB Behaviour) and the scenario's reflection goal.
* **Voice Input & Custom British AI Voices:** Supports browser voice-to-text (Web Speech API) and custom AI Studio Voice Design voices via a Firebase Cloud Function (`/api/tts`) using `gemini-3.8-flash-lite-tts`.
* **Learning Designer Admin Panel (Cog Icon):** Allows tutors or designers to switch presets, edit the system prompt live, and restart the chat.
* **Transcript Export:** Downloads the full conversation and coaching evaluation as a `.md` file.

## Tech Stack

* **Frontend:** Vite + vanilla JavaScript, CSS, and HTML
* **AI & Hosting:** Firebase Hosting, Firebase AI Logic (`gemini-3.8-flash`), and Firebase App Check (reCAPTCHA Enterprise)
* **TTS Proxy:** Firebase Cloud Functions v2 (Node.js 22) calling the Gemini Interactions API (`v1beta/interactions`) with the API key stored in Firebase Secret Manager (`GEMINI_API_KEY`)

## Local Development

```bash
# Install frontend dependencies
npm install

# Run local dev server
npm run dev

# Build production bundle
npm run build
```

## Deployment

The `tts` Cloud Function requires a `GEMINI_API_KEY` secret set in Firebase Secret Manager:

```bash
firebase functions:secrets:set GEMINI_API_KEY --project fenbrook-safety-chat
cd functions && npm install && cd ..
npm run build
firebase deploy --only functions,hosting --project fenbrook-safety-chat
```

## Security Notes

* No private API keys or credentials are stored in this repository. `GEMINI_API_KEY` is managed server-side via Firebase Secret Manager.
* The Firebase `apiKey` and reCAPTCHA Enterprise `siteKey` in `src/main.js` are standard public client identifiers.
