# JANEX Robotics — KAREN AI
## Phase 3.2C F4 Physical Android Device QA Checklist

- **Document Date:** 2026-12-29
- **Project:** JANEX Robotics — KAREN AI
- **Source Baselines:**
  - `/PHASE_3_2C_FINAL_QA_REPORT.md` (`B. READY FOR ANDROID DEVICE QA` — `76/76` automated tests pass; `36/36` physical Android tests **NOT TESTED**)
  - `/PHASE_3_2D_CHECKPOINT_REPORT.md` (Phase 3.2D software work preserved intact; `96/96` automated tests pass; Phase 3.2E **NOT STARTED**)
- **Active Model:** `gemini-3.5-flash-lite`
- **Target Shared HTTPS URL (for Android Chrome):** `https://ais-pre-snjtjitgxzgw6rffrt6wb2-367702790209.asia-southeast1.run.app`
- **Development URL:** `https://ais-dev-snjtjitgxzgw6rffrt6wb2-367702790209.asia-southeast1.run.app`
- **Firestore Database ID:** `ai-studio-karenai-76b3cf31-cc87-417b-9794-d65950453626`
- **Target Account (for optional Cloud Sync checks):** `jan200618jk@gmail.com`
- **Current Overall F4 Status:** **`0 / 36 PASS` · `0 / 36 FAIL` · `36 / 36 NOT TESTED`**

> **Strict Honesty & Freeze Notice:**
> - **Do not fabricate results.** Leave every item marked **`NOT TESTED`** until executed on a real physical Android 12+ smartphone over HTTPS.
> - Desktop emulators, headless browsers, and automated tests **do not** satisfy F4 hardware certification.
> - All existing Phase 3.2D work is preserved intact. **No application source code was modified** to create this checklist.
> - **Phase 3.2E has NOT started** and must not start until F4 passes on real hardware and certification is updated.

---

## 1. Test Device & Environment Setup

Complete this header before starting execution on the physical phone.

| Field | Value to Record |
| :--- | :--- |
| Tester Name | `[Fill before testing]` |
| Test Date / Start Time | `[YYYY-MM-DD HH:MM]` |
| Device Manufacturer & Model | `[e.g., Samsung / Pixel / OnePlus]` |
| Android OS Version | `[Target: Android 12+]` |
| Chrome Version (`chrome://version`) | `[Record exact version]` |
| Installed PWA or Browser Tab? | `[Chrome Tab / Installed Home-Screen PWA]` |
| Total Device RAM / Storage Free | `[e.g., 8 GB RAM / 24 GB free]` |
| Audio Output Device | `[Built-in speaker / Wired / Bluetooth]` |
| Primary Network | `[Wi-Fi / 4G / 5G]` |
| Starting Battery % & Device Temp | `[e.g., 85% / Cool]` |
| Google Search Grounding Setting | `[Record ON/OFF — note: upstream Search ON triggers ~8s fallback]` |
| `KAREN_MEMORY_KEY` Configured? | `[NO (expected default) / YES — AES-256-GCM]` |
| Application URL Used | `https://ais-pre-snjtjitgxzgw6rffrt6wb2-367702790209.asia-southeast1.run.app` |

### Pre-Test Rules
1. Open the **HTTPS** URL in Android Chrome (required by Android for camera and microphone access).
2. Clear Chrome site permissions for this URL **before** running `F4-MIC-01` and `F4-CAM-01` so initial OS permission prompts appear freshly.
3. For each test, mark **one** status: **`PASS`**, **`FAIL`**, or **`NOT TESTED`**. Record actual observations and attach screenshots/screen recordings/timestamps in the **Evidence** column.
4. Keep the Windows laptop **powered off** during core standalone checks to verify independence.

---

## 2. Master Checklist Summary

| Category | Test IDs | Count | PASS | FAIL | NOT TESTED |
| :--- | :--- | :---: | :---: | :---: | :---: |
| Permissions & Privacy Indicators | `F4-MIC-01`–`05`, `F4-PRV-01` | 6 | 0 | 0 | 6 |
| Microphone & Session Reliability | `F4-MIC-06`–`08` | 3 | 0 | 0 | 3 |
| Multilingual Speech (Input & Output) | `F4-LNG-01`–`03` | 3 | 0 | 0 | 3 |
| Voice Playback, Speaker & Echo | `F4-ECH-01`–`07` | 7 | 0 | 0 | 7 |
| Camera & Mobile HUD | `F4-CAM-01`–`09` | 9 | 0 | 0 | 9 |
| Network & Recovery | `F4-NET-01`–`07` | 7 | 0 | 0 | 7 |
| Performance, Memory & Thermal | `F4-RES-01` | 1 | 0 | 0 | 1 |
| **Core Phase 3.2C F4 Total** | **All 36 F4 IDs** | **36** | **0** | **0** | **36** |
| *Add-On: Signed-In Cloud Sync (Phase 3.2D)* | `SYNC-01`–`SYNC-05` | *5* | *0* | *0* | *5* |
| *Add-On: Encryption Key Config (Phase 3.2D)* | `ENC-01`–`ENC-03` | *3* | *0* | *0* | *3* |
| *Add-On: Phase 3.2D Mobile Controls* | `P32D-MOB-01`–`03` | *3* | *0* | *0* | *3* |

---

## 3. Permissions & Privacy Indicators (6 Core F4 Tests)

Covers initial OS permission gating, grant/deny/revoke/recovery workflows, and Android 12+ green microphone/camera privacy indicator synchronization.

| Test ID | Test Procedure | Expected Result | Actual Result | Status (`PASS` / `FAIL` / `NOT TESTED`) | Evidence |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `F4-MIC-01` | Reset site permissions in Chrome. Open the app cold and wait 10 seconds without tapping any mic control. Then tap **Speak** (`header Speak` or `Voice` PTT button). | No OS microphone prompt appears on load. The Android OS microphone permission dialog appears **only** after the user taps **Speak**. | `[Pending device test]` | **NOT TESTED** | `[Screenshot / video timestamp]` |
| `F4-MIC-02` | In the Android permission dialog from `F4-MIC-01`, tap **While using the app** (Allow). Observe the status indicator in **Voice Settings** / header and speak a short phrase (`"Hello KAREN."`). | Permission badge updates to **`Allowed`**, active listening state engages, audio records, Android green mic dot appears, and transcription returns cleanly. | `[Pending device test]` | **NOT TESTED** | `[Screenshot of badge + green dot + transcript]` |
| `F4-MIC-03` | Clear Chrome site permissions, reload, tap **Speak**, and tap **Don't allow** (Deny) in the OS dialog. Repeat once if needed to verify UI clarity. | App displays a clear, friendly permission-denied message (no raw `NotAllowedError` / stack trace) and shows **`Mic disabled`**. No crash, infinite loop, or stuck spinner. | `[Pending device test]` | **NOT TESTED** | `[Screenshot of denied message]` |
| `F4-MIC-04` | Grant mic permission and begin an active recording. While actively recording, swipe to **Android Settings → Apps → Chrome → Permissions → Microphone → Don't allow**, then return to KAREN. | Active `MediaRecorder` / audio track stops immediately on revocation, UI resets cleanly out of listening state, Android green mic dot clears, and a friendly permission error is shown **once** (no crash or ghost recording). | `[Pending device test]` | **NOT TESTED** | `[Screen recording + OS Settings screenshot]` |
| `F4-MIC-05` | After `F4-MIC-04`, re-enable Microphone permission in Android Settings (or Chrome site settings) and return to KAREN **without reloading the page**. Tap **Speak** and say `"What can you do?"`. | Microphone recovers cleanly without requiring a full page reload. Audio records, transcribes, and receives a KAREN response. | `[Pending device test]` | **NOT TESTED** | `[Screen recording / transcript]` |
| `F4-PRV-01` | Test Android 12+ status-bar **green privacy dot** across 4 states: (1) Idle app, (2) Active mic only, (3) Active camera only in **Mobile HUD**, (4) Both active, then tap **Privacy Off** and separately **Stop**. | Green mic/camera indicators appear **only** when the corresponding hardware track is genuinely live, match KAREN's UI state, and extinguish immediately upon tapping **Stop** or **Privacy Off**. | `[Pending device test]` | **NOT TESTED** | `[Screen recording showing top status bar]` |

---

## 4. Microphone & Session Reliability (3 Core F4 Tests)

Covers OS interruptions, repeated hardware allocation/release, and hard privacy cutoff during active capture.

| Test ID | Test Procedure | Expected Result | Actual Result | Status (`PASS` / `FAIL` / `NOT TESTED`) | Evidence |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `F4-MIC-06` | Start voice recording with **Speak**. Mid-utterance, interrupt capture by (a) pressing Home / switching to another app for 5 s, then (b) receiving an incoming call or timer alarm (if available). Return to KAREN. | Microphone track is released safely during interruption. Android green mic dot clears while backgrounded/interrupted. On return, UI is not stuck in "Listening…" or "Processing…", and a new tap on **Speak** works normally. | `[Pending device test]` | **NOT TESTED** | `[Screen recording + return behavior note]` |
| `F4-MIC-07` | Perform **5 consecutive** record → speak a 3-second sentence → stop sessions back-to-back without refreshing the page. | Every session starts, records, stops, resets state cleanly, and shows no overlapping audio, duplicate requests, slowed response, or stuck mic indicator. | `[Pending device test]` | **NOT TESTED** | `[Log of 5 session outcomes + timings]` |
| `F4-MIC-08` | Open **Mobile HUD** and start voice recording (also test mic shutdown button in **Voice Settings**). While actively recording, tap **Privacy Off**. Then attempt to tap `hud-voice-ask` and header **Speak**. | Recording stops immediately, Android green mic dot clears immediately, header button switches to **`Privacy Off`** (disabled), `hud-voice-ask` is disabled, and server blocks `/api/transcribe` (`409`). No further capture occurs until manual **Start Camera** / unlock. | `[Pending device test]` | **NOT TESTED** | `[Screen recording + disabled UI screenshot]` |

---

## 5. Multilingual Speech — Input & Output (3 Core F4 Tests)

Verifies real Android microphone capture, STT accuracy (OS/server provider), AI response quality, spoken TTS clarity, and **Repeat** turn isolation across all three supported languages.

| Test ID | Test Procedure | Expected Result | Actual Result | Status (`PASS` / `FAIL` / `NOT TESTED`) | Evidence |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `F4-LNG-01` | Set language to **English (`en-US`)** in **Voice Settings**. Speak: (1) `"Hello KAREN."`, (2) `"What can you do?"`, (3) a follow-up question. Listen to full TTS reply. Tap **Repeat**. | Accurate English transcription; wake phrase recognized without spurious errors; natural, intelligible speaker playback; playback completes cleanly; **Repeat** replays **only** the latest completed answer (no prior turns concatenated). | `[Pending device test]` | **NOT TESTED** | `[Transcript + audio/video clip + Repeat check]` |
| `F4-LNG-02` | Switch language to **Tamil (`ta-IN`)** in **Voice Settings**. Record a natural Tamil greeting and question (e.g., asking what KAREN can do or explaining a simple topic). Listen to TTS reply. Switch back to English and tap **Repeat** after each turn. | Record honestly whether Android/server STT transcribes Tamil accurately (do not claim support if device voice pack degrades). Tamil response displays cleanly in Tamil script; TTS pronunciation is intelligible; **Repeat** replays only the latest turn; switching back to English works cleanly. | `[Pending device test]` | **NOT TESTED** | `[Screenshot of Tamil text + audio clip + accuracy notes]` |
| `F4-LNG-03` | Switch language to **Japanese (`ja-JP`)** in **Voice Settings**. Record a natural Japanese greeting and short question. Listen to TTS reply. Verify **Repeat** and language switch back to English. | Record honestly whether Android/server STT transcribes Japanese accurately. Japanese text renders properly; TTS pronunciation is intelligible; **Repeat** replays only the latest turn; switching back to English restores English STT/TTS cleanly. | `[Pending device test]` | **NOT TESTED** | `[Screenshot of Japanese text + audio clip + accuracy notes]` |

---

## 6. Voice Playback, Speaker & Echo Handling (7 Core F4 Tests)

Tests real phone acoustic hardware — speaker output, feedback loops, echo cancellation, barge-in, cancellation, and **Repeat** during active playback.

| Test ID | Test Procedure | Expected Result | Actual Result | Status (`PASS` / `FAIL` / `NOT TESTED`) | Evidence |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `F4-ECH-01` | Set phone media volume to ~70% on built-in speaker (no headphones). Ask a question producing a 2–3 sentence answer. | Audio plays audibly through the Android phone speaker with clear voice quality, no clipping, distortion, or cut-off final words, and matches displayed response text. | `[Pending device test]` | **NOT TESTED** | `[Video/audio note + volume %]` |
| `F4-ECH-02` | With built-in speaker at 70–80%, complete a spoken reply and immediately tap **Speak** without speaking. Observe for 4 seconds. | KAREN's own speaker tail does **not** loop back into the microphone or produce self-triggering feedback / squealing / phantom transcripts. | `[Pending device test]` | **NOT TESTED** | `[Observed transcript + audio note]` |
| `F4-ECH-03` | In a quiet room, test acoustic echo cancellation by starting voice input right after TTS finishes (and while using speakerphone output). Repeat with headphones if available as comparison. | Captured user speech is intelligible without loud echo doubling of KAREN's prior voice; browser/Android AEC behaves cleanly without muting the user's voice. | `[Pending device test]` | **NOT TESTED** | `[Comparison notes: speaker vs headset]` |
| `F4-ECH-04` | Ask KAREN for a longer explanation (4+ sentences). Mid-playback, tap the **barge-in** button (`hud-barge-in` / `voice-barge-in-button`) and speak a short interruption question (`"What time is it?"` or `"Explain photosynthesis briefly."`). | Current TTS playback stops immediately upon tapping barge-in, microphone begins listening cleanly, and only the new question is transcribed and answered (no bleed-through from old TTS audio). | `[Pending device test]` | **NOT TESTED** | `[Screen recording + new response transcript]` |
| `F4-ECH-05` | During active TTS playback, speak `"Stop speaking."` using the barge-in / voice control flow (or test hands-free cutoff if supported in current mode). Record exact behavior. | Document clearly whether interruption stops TTS promptly without triggering unrelated commands or re-queuing the cancelled sentence. | `[Pending device test]` | **NOT TESTED** | `[Screen recording + behavior note]` |
| `F4-ECH-06` | While KAREN is speaking a long response, tap **Stop** (stop speaking control) in the HUD / Voice Settings / Conversation view. Wait 5 seconds. | Audio stops immediately (under ~500 ms), no trailing audio chunk resumes playing, and UI returns to idle (`speaking = false`) cleanly. | `[Pending device test]` | **NOT TESTED** | `[Stop latency observation / video]` |
| `F4-ECH-07` | Let a 2-sentence answer finish speaking. Then trigger **Repeat** twice in rapid succession, and also trigger **Repeat** once **while** a previous **Repeat** is still playing. | Overlapping audio never stacks (single active voice stream). Previous playback cancels cleanly and restarts **only** the latest completed answer from the beginning. | `[Pending device test]` | **NOT TESTED** | `[Screen/audio recording + overlap check]` |

---

## 7. Camera & Mobile HUD (9 Core F4 Tests)

Covers Android physical camera lenses, permission lifecycle, HUD/Full-Screen mode behavior, intelligent routing (`BUG #4` / `BUG #3` / `BUG #2` checks on real hardware), and Privacy Shutdown.

| Test ID | Test Procedure | Expected Result | Actual Result | Status (`PASS` / `FAIL` / `NOT TESTED`) | Evidence |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `F4-CAM-01` | Reset Chrome camera permission. Open **Mobile HUD**. Confirm no prompt fires automatically. Tap **Start Camera**. | Android OS camera permission prompt appears **only** after tapping **Start Camera**. Denying shows a friendly message without crashing; allowing proceeds to live preview. | `[Pending device test]` | **NOT TESTED** | `[Screenshot of prompt & result]` |
| `F4-CAM-02` | Grant camera permission and activate **Start Camera**. Observe live preview for 10 seconds in both **Camera HUD** and **Full-Screen Vision** modes. | Live rear camera preview renders smoothly with correct orientation, crisp framing, and readable transparent cyan/blue HUD overlays. Android green camera dot turns ON. (Preview also works offline.) | `[Pending device test]` | **NOT TESTED** | `[Screenshot in both HUD modes]` |
| `F4-CAM-03` | Tap **Stop Camera** (normal shutdown, not Privacy Off). Wait 3 seconds. Switch away from Mobile HUD and return. | Camera preview closes, hardware stream tracks stop, Android green camera dot extinguishes immediately, and **no** unexpected "permission revoked" error appears (`track.onended` detached properly). | `[Pending device test]` | **NOT TESTED** | `[Status bar screenshot / video]` |
| `F4-CAM-04` | While the live camera preview is running, open **Android Settings → Apps → Chrome → Permissions → Camera → Don't allow**, then return to KAREN. | Live preview halts cleanly, resources release, green dot clears, and a clear user-friendly recovery message appears. Re-granting permission and tapping **Start Camera** recovers cleanly. | `[Pending device test]` | **NOT TESTED** | `[Screen recording + Settings screenshot]` |
| `F4-CAM-05` | With live camera preview running, switch **Rear → Front → Rear** using the camera switch control. Repeat twice. | Both physical lenses open cleanly with proper aspect ratio and mirroring/orientation (front camera natural mirror, rear camera unmirrored). No black freeze, hung track, or crash. | `[Pending device test]` | **NOT TESTED** | `[Screenshots of rear & front frames]` |
| `F4-CAM-06` | Keep camera preview active in **Mobile HUD**. Tap `hud-voice-ask` and conduct 3 consecutive spoken turns (including pause/resume of speaking). | Live camera preview continues running smoothly without freezing or disconnecting while microphone capture, transcription, AI reply, and TTS playback execute. | `[Pending device test]` | **NOT TESTED** | `[Screen recording + 3 turn outcomes]` |
| `F4-CAM-07` | With the live camera preview **OPEN** and pointed at an object, ask a **general knowledge** question via voice (`"What can you do?"` and `"Explain photosynthesis briefly."`). | Routes to normal **chat** (does **not** erroneously trigger visual camera analysis / `shouldRouteToVision = false`). Answer responds normally to the general question without describing the camera frame. | `[Pending device test]` | **NOT TESTED** | `[Transcript / screenshot proving chat route]` |
| `F4-CAM-08` | With the live camera preview **OPEN**, point the rear camera at a clearly legible printed page or everyday object. Ask via voice: (a) `"What am I looking at?"`, (b) `"Read this paragraph about..."` / `"Identify text visible in the image."`. | Routes to **vision** analysis, preserves the **full spoken user prompt verbatim** (including qualifiers), accurately describes the real object / reads visible text, and does not save images permanently by default. | `[Pending device test]` | **NOT TESTED** | `[Photo of target + screenshot of HUD response]` |
| `F4-CAM-09` | With live camera preview **AND** active vision / auto-scan / voice ready, tap **Privacy Off**. Try tapping **Voice question**, quick-prompt buttons, `hud-voice-ask`, and header **Speak**. Then explicitly tap **Start Camera** to restore. | Camera tracks, mic capture, TTS output, and auto-scan stop immediately; green OS dots clear; all HUD voice/text/vision-ask controls become disabled; backend rejects `/api/vision/hud/analyze` (`409`). Manual **Start Camera** unlocks cleanly and re-enables controls. | `[Pending device test]` | **NOT TESTED** | `[Screen recording before/during/after Privacy Off]` |

---

## 8. Network & Recovery (7 Core F4 Tests)

Tests real mobile radio conditions (Wi-Fi/cellular handoff, brief drops, Airplane Mode, chat/speech/camera recovery, and error friendliness with zero raw `MODEL_FIRST_CHUNK_TIMEOUT` leaks).

| Test ID | Test Procedure | Expected Result | Actual Result | Status (`PASS` / `FAIL` / `NOT TESTED`) | Evidence |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `F4-NET-01` | Run on normal stable Wi-Fi or 4G/5G: send 1 text chat turn, 1 voice turn, and 1 HUD vision scan. Record approximate latencies (also note whether Search Grounding fallback triggered). | All 3 succeed cleanly with intelligible answers and **no raw internal error codes**. Note measured turnaround times accurately (expect ~8–18 s when Search Grounding ON triggers the controlled 8 s fallback; ~1.3–3.5 s when Search OFF). | `[Pending device test]` | **NOT TESTED** | `[Latency notes + network type]` |
| `F4-NET-02` | Start a chat/voice request, then briefly toggle Wi-Fi OFF for 3–5 seconds (or walk out of signal briefly) and turn Wi-Fi back ON. | Request fails gracefully with a **user-friendly network error message** (no stack trace, no `MODEL_FIRST_CHUNK_TIMEOUT`, no hung spinner). UI unlocks so the user can retry immediately. | `[Pending device test]` | **NOT TESTED** | `[Screenshot of error message]` |
| `F4-NET-03` | Enable **Airplane Mode** while the app is open. Attempt: (a) open **Memory** / cached notes, (b) send a chat message, (c) start camera preview in **Mobile HUD**. Then disable **Airplane Mode**. | App shows Offline indicator; cached read-only notes remain accessible; chat returns a clear offline/friendly message (no crash); **local camera preview still opens and runs offline**. Turning Airplane Mode off clears offline state cleanly. | `[Pending device test]` | **NOT TESTED** | `[Screen recording of Airplane Mode cycle]` |
| `F4-NET-04` | After disabling **Airplane Mode** (or switching **Wi-Fi → 4G/5G → Wi-Fi**), wait 5–10 seconds without reloading. | App detects restored connectivity automatically, status returns to **Online**, and no permanent broken socket/offline lock remains. | `[Pending device test]` | **NOT TESTED** | `[Screenshot of restored Online badge]` |
| `F4-NET-05` | Immediately after network restoration in `F4-NET-04`, send a follow-up question in the **same conversation** thread. | Chat streams cleanly without duplicate assistant messages, preserves prior thread context, and responds normally. | `[Pending device test]` | **NOT TESTED** | `[Screenshot of follow-up response]` |
| `F4-NET-06` | After network restoration, record a spoken question via **Speak** and listen to the full spoken TTS answer. | Both STT transcription and TTS streaming playback recover cleanly without requiring a full page reload or browser restart. | `[Pending device test]` | **NOT TESTED** | `[Audio/video clip + transcript]` |
| `F4-NET-07` | With the live camera preview running in **Mobile HUD**, toggle **Airplane Mode ON for 5 seconds → OFF**, then tap **Scan** / ask `"What am I looking at?"`. | Live camera preview continues uninterrupted throughout the network drop and recovery; visual analysis resumes cleanly once connectivity returns. | `[Pending device test]` | **NOT TESTED** | `[Screen recording of continuous preview + scan]` |

---

## 9. Performance, Memory & Thermal Profile (1 Core F4 Test)

Sustained physical session measurement — record **measured numbers only**, never estimates.

| Test ID | Test Procedure | Expected Result | Actual Result | Status (`PASS` / `FAIL` / `NOT TESTED`) | Evidence |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `F4-RES-01` | Run a continuous **15-minute mixed session** on the physical phone (camera preview open in Mobile HUD, 5+ voice/text turns, 2–3 HUD scans, 2 camera switches, TTS playback). Record device metrics below at `T=0`, `T=7 min`, and `T=15 min`. | App remains responsive with no browser tab crash/OOM reload, no severe UI jank, no extreme overheating warning, and reasonable battery drain. Capture honest measurements below. | `[Pending device test]` | **NOT TESTED** | `[Battery stats screenshot + DevTools/notes]` |

### `F4-RES-01` Measurement Worksheet (Fill on Real Hardware)

| Metric | `T = 0 min` | `T = 7 min` | `T = 15 min` | Notes |
| :--- | :---: | :---: | :---: | :--- |
| Battery Level (%) | `[%]` | `[%]` | `[%]` | Total drain: `[%]` over 15 min |
| Device Temperature / Feel | `[Cool/Warm/Hot]` | `[Cool/Warm/Hot]` | `[Cool/Warm/Hot]` | Optional °C from Settings/app |
| RAM Usage (Chrome / System) | `[MB or N/A]` | `[MB or N/A]` | `[MB or N/A]` | Record source (e.g., Android Dev Options) |
| CPU / Responsiveness | `[Smooth/Lag]` | `[Smooth/Lag]` | `[Smooth/Lag]` | Note any stutter during cam + voice |
| Tab Reloads / Crashes | `[0]` | `[count]` | `[count]` | Include any `Aw, Snap!` events |
| Network Data Consumed | `[MB or N/A]` | `[MB or N/A]` | `[MB or N/A]` | Test Low-Bandwidth toggle if needed |

---

## 10. Supplementary Checks — Signed-In Cloud Sync, Encryption Key & Phase 3.2D Mobile Controls

> **Accounting Note:** These checks are tracked **separately** from the **36 core Phase 3.2C F4 tests** above so the Phase 3.2C baseline count (`36`) remains exact. Complete them before certifying Phase 3.2D as **Production Ready** (per `/PHASE_3_2D_CHECKPOINT_REPORT.md`).

### 10A. Signed-In Firebase Cloud Sync (`SYNC-01` – `SYNC-05`)

Requires interactive Google Sign-In using verified account `jan200618jk@gmail.com` against Firestore DB `ai-studio-karenai-76b3cf31-cc87-417b-9794-d65950453626` via **Settings → Cloud & limits**.

| Test ID | Test Procedure | Expected Result | Actual Result | Status (`PASS` / `FAIL` / `NOT TESTED`) | Evidence |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `SYNC-01` | Open **Settings → Cloud & limits** on Android Chrome. Tap **Sign in with Google** (`cloud-signin-btn`) and sign in with verified account `jan200618jk@gmail.com`. | Session completes cleanly on mobile Chrome (popup/redirect works without blocking), displays signed-in name, email, and **`· verified`** badge. | `[Pending live sign-in test]` | **NOT TESTED** | `[Screenshot of verified signed-in panel]` |
| `SYNC-02` | Toggle **`Sync approved memories with cloud account`** (`toggle-memory-sync`) **OFF**, create a test memory, and tap **Sync to Cloud**. | Sync skips uploading memories and shows honest status: *"Synced X notes and Y chat titles. Memory sync is turned off."* Verify test memory does not upload. | `[Pending live sign-in test]` | **NOT TESTED** | `[Screenshot of sync message]` |
| `SYNC-03` | Re-enable **`toggle-memory-sync`**, create a uniquely tagged test memory on Android, and tap **Sync to Cloud** (`cloud-sync-push`). Confirm it appears on a second session / laptop, then delete it locally and tap **Sync to Cloud** again. | First push uploads the approved memory and updates sync status. After local delete, Memory view shows honest deletion notice, and second push propagates the tombstone deletion (`1 cloud deletions confirmed`) and removes it from Firestore. | `[Pending live sign-in test]` | **NOT TESTED** | `[Push summary screenshot + second-device check]` |
| `SYNC-04` | On a second signed-in client (or laptop), add/edit a cloud memory and tap **Pull from Cloud** (`cloud-sync-pull`) on Android. Also test editing the **same** memory differently on both sides before pulling. | New cloud memory merges cleanly locally; conflicting edits are surfaced with honest message (*"X memory edit conflict(s) flagged for review."*). Zero silent overwrites or crashes. | `[Pending live sign-in test]` | **NOT TESTED** | `[Screenshot of pull & conflict message]` |
| `SYNC-05` | While signed in, enable Airplane Mode and check the Cloud Sync panel. Then turn Airplane Mode OFF, tap **Sync to Cloud** / **Pull from Cloud**, and confirm privacy guarantee (no camera frames, audio, or API keys uploaded). | Offline state shows **`Offline · cached notes available`** and disables push/pull buttons cleanly. After reconnecting, sync works normally. Verify Firestore contains only approved text memories, notes, conversation titles, and preferences. | `[Pending live sign-in test]` | **NOT TESTED** | `[Offline screenshot + Firestore check note]` |

### 10B. Encryption Key Configuration (`ENC-01` – `ENC-03`)

Verifies honest disclosure when `KAREN_MEMORY_KEY` is unset (current default) and encrypted-at-rest behavior if configured in the deployment environment.

| Test ID | Test Procedure | Expected Result | Actual Result | Status (`PASS` / `FAIL` / `NOT TESTED`) | Evidence |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `ENC-01` | With `KAREN_MEMORY_KEY` **unset** (current environment baseline), open **Memory** view (`memory-encryption-banner`) and check `GET /api/memories/status`. | Banner honestly displays **`Local storage unencrypted (KAREN_MEMORY_KEY not configured)`** and API returns `encryption.enabled: false`, `algorithm: "none"`. No misleading "End-to-End Encrypted" claim appears. | `[Pending verification on target env]` | **NOT TESTED** | `[Screenshot of banner + JSON snippet]` |
| `ENC-02` | *(When deploying with encryption enabled)* Configure a 32-byte `KAREN_MEMORY_KEY` environment secret (never committed to source control or UI). Restart backend, open **Memory** view, check `GET /api/memories/status`, and save + reload a test memory. | API reports `encryption.enabled: true` and `algorithm: "aes-256-gcm"`; banner updates honestly explaining **server-side encryption at rest (NOT client-only E2EE because the server decrypts approved memories for AI prompts)**. Memory reads/writes succeed cleanly. | `[Pending secret configuration]` | **NOT TESTED** | `[Status JSON + banner screenshot (never paste key)]` |
| `ENC-03` | In **Memory** view, attempt to save a fake API key string (`AIzaSyTEST...`) and a fake password (`password=Test1234!`). Also verify `KAREN_MEMORY_KEY` and `GEMINI_API_KEY` are never exposed in client UI/network responses. | Both sensitive strings are blocked cleanly (`HTTP 400` / friendly rejection message). Zero secrets appear in UI, Settings, or client API payloads. | `[Pending device check]` | **NOT TESTED** | `[Screenshot of rejection notice]` |

### 10C. Phase 3.2D Mobile Touch & Safety Controls (`P32D-MOB-01` – `P32D-MOB-03`)

Optional mobile-viewport verification of the Phase 3.2D controls already preserved in the checkpoint (touch usability on real Android Chrome).

| Test ID | Test Procedure | Expected Result | Actual Result | Status (`PASS` / `FAIL` / `NOT TESTED`) | Evidence |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `P32D-MOB-01` | In **Conversation** view on Android Chrome, conduct 2 turns, then tap **Reset context** (`reset-context-btn`) and send a follow-up asking about the pre-reset turn. | Button is easily tappable on phone width; context resets cleanly for that thread only; post-reset follow-up respects the new cutoff without deleting message history. | `[Pending device test]` | **NOT TESTED** | `[Screenshot before/after reset]` |
| `P32D-MOB-02` | In **Memory** view on Android Chrome, create a test memory with `7 days` retention, verify status label & banner layout, then test **`Clear category`** inline confirmation (cancel first, then clear only the test item/category). | Layout fits cleanly on mobile viewport without horizontal clipping; retention badge displays properly; inline confirmation works reliably via touch without native `window.alert`/`confirm`. | `[Pending device test]` | **NOT TESTED** | `[Mobile screenshots]` |
| `P32D-MOB-03` | In **Settings → AI configuration**, test all 5 proactive toggles (`toggle-proactive-suggestions`, `notifications`, `reminders`, `project`, `memory`) and verify **Privacy Off** in Mobile HUD immediately hides any proactive suggestions strip (`proactive-suggestions-strip`). | All 5 toggles respond reliably to touch and persist; turning master OFF clears suggestions; activating **Privacy Off** unconditionally suppresses proactive suggestions until unlocked. | `[Pending device test]` | **NOT TESTED** | `[Screenshots of toggles + hidden strip]` |

---

## 11. Defect Log (Record Any Failures Found During Testing)

| Defect ID | Related Test ID | Severity (`Critical`/`High`/`Medium`/`Low`) | Steps to Reproduce | Observed vs Expected | Screenshot / Video Ref | Resolution Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `DEF-01` | `[e.g., F4-ECH-04]` | `[Severity]` | `[Steps]` | `[Details]` | `[Ref]` | `[Open]` |
| `DEF-02` | `[ ]` | `[ ]` | `[ ]` | `[ ]` | `[ ]` | `[ ]` |
| `DEF-03` | `[ ]` | `[ ]` | `[ ]` | `[ ]` | `[ ]` | `[ ]` |

---

## 12. Final Sign-Off & Certification Gate

- **Do NOT mark Phase 3.2C F4 as PASS or claim physical Android compatibility until every required row above has real-device evidence.**
- **Do NOT start Phase 3.2E** until Phase 3.2C F4 hardware defects (if any) are resolved and Phase 3.2D live sync/encryption decisions are reviewed and signed off.

| Sign-Off Item | Status | Tester / Reviewer | Date |
| :--- | :---: | :--- | :--- |
| Core Phase 3.2C F4 Tests (`36/36`) | **NOT TESTED** | `[Pending]` | `[YYYY-MM-DD]` |
| Signed-In Cloud Sync Add-On (`SYNC-01`–`05`) | **NOT TESTED** | `[Pending]` | `[YYYY-MM-DD]` |
| Encryption Key Config Add-On (`ENC-01`–`03`) | **NOT TESTED** | `[Pending]` | `[YYYY-MM-DD]` |
| Phase 3.2D Mobile Controls Add-On (`P32D-MOB-01`–`03`) | **NOT TESTED** | `[Pending]` | `[YYYY-MM-DD]` |
| **Final Certification Decision** | **PENDING REAL ANDROID DEVICE TESTING** | `[Pending]` | `[YYYY-MM-DD]` |
