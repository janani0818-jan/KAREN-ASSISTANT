# JANEX Robotics — KAREN AI
## Milestone 3.2C: Natural Voice Interaction — Architecture & Test Report

---

## 1. Platform Architecture & Honest Wake-Phrase Note

This project is an **installable React + Vite + Express HTTPS PWA** — it does **not** include a native Kotlin/Gradle Android Studio build. All Milestone 3.2C voice capabilities extend the existing KAREN AI backend and dual HUD interface (preserving Phases 1, 2, 3.2A, and 3.2B) with zero Windows laptop dependency:

- **Voice Input & Lifecycle** (`src/hooks/useVoiceEngine.ts`):
  - Single foreground microphone stream (`echoCancellation`, `noiseSuppression`, `autoGainControl`) via `MediaRecorder` → `POST /api/transcribe` (`gemini-3.5-transcribe`, `store: false`).
  - Automatic fallback to browser `SpeechRecognition` when `MediaRecorder` is unavailable.
  - Permission queried safely via `navigator.permissions.query({ name: 'microphone' })` without unsolicited OS prompts.
  - Releases microphone tracks and stops speech automatically on `visibilitychange` (hidden) and `pagehide` to respect Android foreground microphone restrictions.
- **Speech Output (TTS)** (`src/hooks/useVoiceEngine.ts`, `server/ai.ts`, `server.ts`):
  - Streaming neural TTS (`POST /api/tts/stream`, `gemini-3.8-flash-lite-tts`, 24kHz PCM SSE, `store: false`) with automatic fallback to browser `window.speechSynthesis` (no paid voice required).
  - Supports **pause**, **resume**, **immediate stop**, **repeat previous answer**, configurable **speech rate**, **voice persona / device voice**, and language tagging.
- **Wake-Phrase Limitation**:
  - Browser/PWA wake-phrase listening (`Foreground wake`) runs **only while the app is open and explicitly toggled on by the user** — it stops automatically when hidden.
  - Always-on background wake-word detection is **not** claimed and requires a native Android foreground service wrapper. Push-to-talk is the reliable primary trigger.
- **Conversation & Memory Integration** (`src/App.tsx`, `src/components/MobileHudView.tsx`):
  - Reuses KAREN's existing `/api/chat/stream` conversation engine directly from the phone (context, persona, approved memories, tools).
  - Consequential voice commands (`remember this`, `save note`, `stop vision`) require explicit inline confirmation (`Confirm` / `Cancel`) before saving persistent memory or halting scanning.
- **Languages (`SUPPORTED_VOICE_LANGUAGES`)**:
  - **English** (`en-US`, `en-GB`, `en-IN`, `en-AU`) — primary.
  - **Tamil** (`ta-IN`) — wired for STT/TTS; **requires physical Android device testing**.
  - **Japanese** (`ja-JP`) — wired for STT/TTS; **requires physical Android device testing**.

---

## 2. Privacy & Security Safeguards

- Explicit microphone permission request on user tap only; never silently records in background.
- Zero raw audio stored on client or server (`store: false` on STT/TTS API calls).
- Partial recordings discarded on **Mic off** / **Privacy Off** / backgrounding — no audio sent after listening stops.
- All backend credentials remain strictly server-side over HTTPS; budget/rate limits enforced on `/api/transcribe`, `/api/tts/stream`, and `/api/chat/stream`.
- Self-echo heuristic (`isLikelySelfEcho`) + wake-listener suppression during playback reduce speaker feedback.

---

## 3. Part J — Test Report (Honest Status)

> No physical Android smartphone, microphone, or speaker hardware exists in this cloud container. Hardware/device items are marked **BLOCKED** and must be verified on your Android phone over HTTPS.

| # | Test Item | Method | Status | Notes |
| --- | --- | --- | --- | --- |
| 1 | Microphone permission | Permission query logic + UI badge (`Mic permission`) | **PASS** (code/UI) / **BLOCKED** (OS dialog) | Queries safely without auto-prompting; Android OS prompt requires real phone. |
| 2 | Push-to-talk | `togglePushToTalk` + `VoiceSettingsView` & HUD `Ask` button | **PASS** (code/UI) / **BLOCKED** (live mic) | Verified controls and state transitions; real capture requires device mic. |
| 3 | Speech recognition | `/api/transcribe` + `dedup` + Unicode unit tests | **PASS** (logic/API) / **BLOCKED** (live voice) | Live human speech capture requires physical mic. |
| 4 | Spoken response | Streaming neural TTS + device fallback logic | **PASS** (code/UI) / **BLOCKED** (real speaker) | Verified playback/fallback code paths; audio output requires device speaker. |
| 5 | Natural conversation | Existing `/api/chat/stream` reused directly | **PASS** (integration) | General voice questions inside HUD forward directly to KAREN backend conversation. |
| 6 | Conversation context | Preserved in `App.tsx` + `server/ai.ts` | **PASS** | Same persistent conversation history, persona, and approved memory store. |
| 7 | Interrupting KAREN (barge-in) | `interruptAndListen()` + `isLikelySelfEcho()` unit tests + HUD button | **PASS** (logic/UI) / **BLOCKED** (acoustic echo) | Real speaker-to-mic echo cancellation requires physical phone test. |
| 8 | Repeat answer | `repeatLastAnswer()` + `"repeat that"` command unit test | **PASS** (logic/UI) / **BLOCKED** (speaker) | Text answer stays visible and replays previous spoken output. |
| 9 | Stop speaking | `stopSpeaking()` + `"stop speaking"` command unit test | **PASS** | Cancels Web Audio nodes, aborts SSE stream, and calls `speechSynthesis.cancel()`. |
| 10 | Camera + voice together | Single persistent `<video>` mount preserved across voice controls | **PASS** (DOM/architecture) / **BLOCKED** (hardware) | Voice controls never recreate camera stream; physical dual-use needs phone. |
| 11 | English speech | Allowlist + command parser + STT/TTS wiring | **PASS** (logic/UI) / **BLOCKED** (real voice) | Primary configured language (`en-US`, `en-GB`, `en-IN`, `en-AU`). |
| 12 | Tamil speech (`ta-IN`) | Allowlist + Unicode dedup test + STT/TTS wiring | **BLOCKED** | Must be verified on physical Android device; OS/browser voice pack varies. |
| 13 | Japanese speech (`ja-JP`) | Allowlist + Unicode dedup test + STT/TTS wiring | **BLOCKED** | Must be verified on physical Android device; OS/browser voice pack varies. |
| 14 | Network disconnection | `deriveVoiceHudState` → `Connection lost` + device TTS fallback | **PASS** (logic) | UI indicates connection loss clearly; local offline fallback preserved. |
| 15 | Resource release | `shutdownMicrophone`, `visibilitychange`, `pagehide`, unmount cleanup | **PASS** (logic) | Stops all mic tracks, discards chunks, closes `AudioContext`. |
| 16 | Phase 1 & Phase 2 regression | Full unit test suite + `tsc --noEmit` + Vite build | **PASS** | Existing features, budgets, memory, and settings intact. |
| 17 | Phase 3.2B camera regression | Persistent HUD viewport + Playwright desktop & mobile check | **PASS** (UI) / **BLOCKED** (real lens) | Camera HUD and Full-Screen Vision switch cleanly with zero overlap. |

---

## 4. Real-Device Android Checklist

- [ ] Open the hosted HTTPS URL on Android Chrome and grant Microphone permission only when tapping **Push-to-talk** / **Ask**.
- [ ] Test **English** conversational turn: verify live text, spoken reply, and follow-up context.
- [ ] Tap **Interrupt & Ask** while KAREN is speaking -> verify speech stops immediately and your new question is processed.
- [ ] Say `"KAREN, repeat that."` and `"KAREN, stop speaking."`
- [ ] With live camera open, ask `"KAREN, describe this."`, `"KAREN, read this text."`, `"KAREN, switch to full-screen mode."`, and `"KAREN, stop vision."` (confirm card appears before stopping).
- [ ] Test **Tamil (`ta-IN`)** and **Japanese (`ja-JP`)** in **Voice** settings and verify STT accuracy and TTS voice availability on your phone.
- [ ] Toggle **Mic off** / minimize app -> verify Android's green microphone indicator turns off immediately.
- [ ] Test Airplane Mode -> verify `Connection lost` status appears and no fake online reply is shown.
