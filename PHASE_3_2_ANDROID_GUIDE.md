# JANEX Robotics — KAREN AI
## Phase 3.2 Standalone Android Personal AI Assistant Guide

This guide documents how to run KAREN AI independently on an Android smartphone (without requiring the Windows 11 ARM64 laptop to stay turned on), how optional laptop sync works, how costs and privacy are enforced, and what still requires physical Android hardware verification.

---

## 1. Architecture Overview

| Layer | Technology | Role |
| --- | --- | --- |
| **Android Client** | Installable HTTPS PWA (`Mobile HUD` + `Conversation` + `Memory` + `Organiser`) | Independent camera, microphone, speaker, offline read-only cache (`localStorage` + Firestore `persistentLocalCache`), context profiles (`Default`, `College`, `Shop`, `Outdoor`, `Library`). |
| **Independent Cloud Backend** | Express + Node.js (`server.ts`) + `@google/genai` Interactions API | Keeps `GEMINI_API_KEY` strictly server-side, enforces burst throttle (`35 req/min`) and daily request/USD spending caps (`429`), handles streaming chat, neural TTS (`Kore`), STT (`gemini-3.5-transcribe`), and structured vision (`gemini-3.5-flash-lite`). |
| **Cloud Sync (Optional Laptop Link)** | Firebase Auth (Google Sign-In) + Cloud Firestore (`ai-studio-karenai-76b3cf31-cc87-417b-9794-d65950453626`) | Synchronizes approved memories, saved notes (`college`, `shopping`, `general`, `engineering`), conversation metadata, and preferences under `/users/{uid}/...`. **Raw camera frames, audio recordings, and secrets are never uploaded.** |
| **Windows 11 ARM64 Laptop** | Optional Companion (`Dell Inspiron 14`, Snapdragon X Plus) | Can be powered off completely; when online and signed into the same Google account, pushes/pulls approved memories and notes. |

---

## 2. Installing on Android

### Option A — Standalone HTTPS PWA (Ready Now)
1. Open the hosted HTTPS URL in **Android Chrome**.
2. Tap the **Install** button in the top bar (or Chrome menu **⋮ → Add to Home screen / Install app**).
3. Launch KAREN from the Android home screen for full-screen standalone operation.
4. Open **Mobile HUD** and grant Camera and Microphone permissions only when prompted after tapping **Start Camera** or **Ask**.
5. Open **Settings → Cloud & limits**, sign in with Google, and set your daily request/spend limits.

### Option B — Native Android APK Wrapper (For Background Wake-Word / Foreground Service)
True background wake-word listening while the screen is off or in another app cannot be done in a web browser/PWA due to Android OS foreground-service and battery-optimization rules. To package this codebase as a native Android APK:
- Use **Capacitor** or a **Trusted Web Activity (TWA)** pointing at the HTTPS backend.
- Add a dedicated Android `FOREGROUND_SERVICE_MICROPHONE` service only if you explicitly want screen-off wake-word detection, with a persistent notification and instant stop button.
- Do **not** promise unrestricted background microphone access on Android 14+.

---

## 3. Security & Privacy Safeguards

- **Server-side API key only**: `GEMINI_API_KEY` stays strictly in server environment variables.
- **No hidden capture**: Switching context profiles (`Default`, `College`, `Shop`, `Outdoor`, `Library`) never starts the camera or microphone.
- **Quiet Library mode**: Selecting **Library** mutes auto-spoken replies and displays text-only guidance.
- **Approval before permanent vision saves**: Visual observations remain in session memory until the user taps **Save observation** or **Save note** (or says *"Remember this"*), and confirmation is shown only after SQLite confirms the write.
- **Immediate Privacy Off**: Cuts active camera tracks, microphone listening, speech output, and auto-scan loops, and locks `/api/vision/hud/analyze` (`409`) until the user restarts manually.
- **Secret filtering**: Passwords, API keys, and payment numbers are blocked client- and server-side before saving to memory.
- **Firestore rules review**: `firestore.rules` enforces verified Google sign-in and strict owner-only access (`request.auth.uid == userId`). **Review and harden `firestore.rules` before sharing the app broadly or adding multi-user features.**

---

## 4. Cost Controls & Mobile Bandwidth

- **Default model**: `gemini-3.5-flash-lite` (fast and low-cost for voice and vision).
- **Daily caps** (`Settings → Cloud & limits`):
  - Default request limit: `250 requests / day`
  - Default spend cap: `$1.00 / day` (estimated conservatively per request: Chat `$0.0005`, Vision `$0.0012`, STT `$0.0008`, TTS `$0.0006`).
  - Server returns HTTP `429` immediately when either cap or the `35 req/min` burst limit is hit.
- **Low-bandwidth mode**: Downscales frames from `960px @ 0.78` to `640px @ 0.62` JPEG before transmission to cut mobile data and latency.
- **Duplicate-frame skipping**: Unchanged camera frames reuse the previous analysis without consuming an AI call.

---

## 5. Voice Commands (Foreground / Push-to-Talk)

- `"Hey KAREN"` — Wake acknowledgement
- `"What am I looking at?"` — Structured scene & object scan
- `"Explain this"` — Detailed explanation with uncertainty notes
- `"Read this"` — OCR verbatim read of legible text
- `"Remember this"` / `"Remember this: ..."` — Saves approved memory to SQLite
- `"Save this to college notes"` / `"Save this to shopping notes"` — Saves categorized note
- `"Find my previous notes"` / `"Find my notes about ..."` — Searches saved notes & memories
- `"What did we discuss yesterday?"` — Queries yesterday's conversation titles
- `"Show my saved memories"` — Opens the Memory view
- `"Switch camera mode"` / `"Switch full-screen mode"` — Switches HUD layout without restarting the camera
- `"Stop vision"` / `"Resume vision"` — Pauses or resumes frame analysis

---

## 6. Verification Scope (Cloud Container vs Real Android Hardware)

- **Tested in cloud container**: Unit tests, backend REST/SSE/WS endpoints, daily usage & `429` budget enforcement, expanded memory categories, Firestore rules linting & deployment, desktop (`1440×900`) and mobile viewport (`390×844`) Playwright UI inspection.
- **BLOCKED (requires physical Android smartphone)**: Hardware rear/front camera lens switching, real microphone/Bluetooth headset acoustics, cellular-to-Wi-Fi handoff latency, Android battery drain, screen-off foreground-service wake-word behavior, and live Google Sign-In popup on an actual Android device.
