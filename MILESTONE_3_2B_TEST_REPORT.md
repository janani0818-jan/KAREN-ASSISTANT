# JANEX Robotics — KAREN AI
## Milestone 3.2B: Android Camera + Dual HUD Interface — Architecture & Test Report

---

## 1. Platform Architecture Note (CameraX vs Android-Compatible WebRTC PWA)

This workspace is an **installable React + Vite + Express HTTPS PWA** — it does **not** contain a native Kotlin/Gradle Android Studio project or Android SDK/CameraX build toolchain.

To extend the existing KAREN AI application (without creating a disconnected demo or breaking Phase 1, 2, or 3.2A):
- Implemented CameraX-style modular controllers using **WebRTC `navigator.mediaDevices.getUserMedia`** and Android-compatible lifecycle events (`visibilitychange`, `pagehide`, `navigator.permissions.query`):
  - **Camera Engine**: `src/hooks/useMobileCameraEngine.ts`
  - **Display Mode Controller**: `src/lib/hudControllers.ts` + `src/hooks/useDisplayModeController.ts`
  - **Vision Frame Manager**: `src/lib/hudControllers.ts` + `src/hooks/useVisionFrameManager.ts`
  - **Dual HUD & Full-Screen Vision UI**: `src/components/MobileHudView.tsx`
- **Known web/PWA limitations on Android**:
  - Android Chrome requires **HTTPS** (or `localhost` via USB `adb reverse tcp:3000 tcp:3000`) for live `getUserMedia` camera access.
  - Camera preview cannot run while the screen is off or the app is fully backgrounded (tracks suspend cleanly on hide and recover on return).
  - For a native Android APK with CameraX / `FOREGROUND_SERVICE_CAMERA`, wrap this app with **Capacitor** or a Kotlin **CameraX** bridge reusing the same backend APIs.

---

## 2. Deliverables Implemented

1. **Camera Controller** (`src/hooks/useMobileCameraEngine.ts`)
   - Rear (`environment`) and front (`user`) lens selection & switching (stops old tracks before opening the new lens).
   - Permission check without unsolicited prompting; requests permission only when user taps **Start Camera**.
   - Start, pause (`track.enabled = false`), resume, and stop (`track.stop()`, `srcObject = null`, live track count = `0`).
   - Background suspension & foreground recovery (`shouldAutoResumeOnForeground` — never restarts an explicitly stopped or privacy-locked camera).
   - Local live preview works without internet; zero images/videos saved by default.
2. **Display Mode Controller** (`src/lib/hudControllers.ts`, `src/hooks/useDisplayModeController.ts`)
   - Exposes `switchToCameraHUD()`, `switchToFullScreenVision()`, `toggleDisplayMode()`, `getCurrentDisplayMode()`.
   - Keeps a single persistent `<video>` mount across layout switches so the camera session is never recreated.
3. **Vision Frame Manager** (`src/hooks/useVisionFrameManager.ts`)
   - On-demand and adjustable interval (`2–30s`) frame capture using `captureVideoFrame` (`src/lib/imageProcessor.ts`).
   - Resizes & compresses frames (`960px @ 0.78` standard or `640px @ 0.62` low-bandwidth).
   - Single-flight concurrency guard prevents overlapping requests.
   - Immediately aborts in-flight HTTP calls and stops transmission when **Stop Vision** or **Privacy Off** is pressed.
   - Tracks `lastSuccessAt`, `lastFrameBytes`, `totalAnalyzed`, `droppedConcurrent`, `blockedOffline`.
   - Zero fabricated recognition results or invented bounding boxes.
4. **Camera HUD Mode** & **Full-Screen Vision Mode** (`src/components/MobileHudView.tsx`)
   - Futuristic dark cyan/blue tactical interface with `KAREN · HUD` / `KAREN · VISION` branding.
   - Live camera, listening, processing, and AI connection status pills.
   - Inline **Text question** button & input directly inside Camera HUD mode, plus **Voice question**, **Camera switch**, **Pause/Resume**, and **Stop Vision**.
   - Full-Screen Vision layout places preview on top and analysis/frame telemetry/recent observations/Ask KAREN below on mobile (side-by-side on desktop).
5. **Privacy & Permission Safeguards**
   - Camera and microphone stay off until explicitly triggered.
   - Immediate **Privacy Off** shuts down camera, mic, audio output, auto-scan, and locks `/api/vision/hud/analyze` (`409`).
   - Preserves all Phase 3.2A context profiles (`Default`, `College`, `Shop`, `Outdoor`, quiet `Library`) and approval-based memory/note saving.

---

## 3. Android Installation Instructions

1. Open the hosted HTTPS URL in **Android Chrome** (laptop does **not** need to be on).
2. Tap **Install** in the header (or Chrome menu **⋮ → Add to Home screen / Install app**).
3. Launch **KAREN AI** from the home screen and open **Mobile HUD**.
4. Tap **Start Camera** and grant camera permission when prompted.
5. Tap **Camera HUD** / **Full-Screen Vision** / **Toggle Mode** to switch instantaneously.
6. Use **Stop Vision** or **Privacy Off** at any time to release hardware camera resources immediately.

---

## 4. Test Report (Honest Status)

| # | Test Item | Method | Status | Notes |
| --- | --- | --- | --- | --- |
| 1 | Camera permission handling | Code + Hook logic + UI badge (`permissionState`) | **PASS** (code/UI) / **BLOCKED** (OS prompt) | Queries permission without auto-prompt; real Android system dialog requires physical phone. |
| 2 | Rear camera (`environment`) | Controller code + constraints | **BLOCKED** | Requires physical Android rear camera lens. |
| 3 | Front camera (`user`) | Controller code + mirrored preview CSS | **BLOCKED** | Requires physical Android front camera lens. |
| 4 | Camera switching | Unit/hook logic (`releaseTracks` -> opposite lens) | **BLOCKED** | Hardware lens swap requires physical phone. |
| 5 | Live preview | Persistent `<video>` mount verified in headless Chromium | **PASS** (DOM/UI) / **BLOCKED** (hardware feed) | Container has no physical webcam. |
| 6 | Camera pause and resume | Hook lifecycle + UI controls | **PASS** (logic) / **BLOCKED** (hardware feed) | Pause sets `track.enabled = false` and halts frame transmission. |
| 7 | Camera stop & Stop Vision | Hook + Frame Gate unit tests (`stop()` blocks `force: true`) | **PASS** | Immediately aborts requests and clears tracks (`activeTrackCount: 0`). |
| 8 | Switching between HUD modes | Unit tests (`createDisplayModeController`) + Playwright UI switch | **PASS** | `switchToCameraHUD`, `switchToFullScreenVision`, `toggleDisplayMode`, `getCurrentDisplayMode` verified; single `<video>` stays mounted. |
| 9 | App background & foreground | Unit tests (`shouldAutoResumeOnForeground`) | **PASS** (logic) / **BLOCKED** (Android OS) | Real Android task-switcher resume requires physical phone. |
| 10 | Offline camera preview | Frame Gate unit test (`offline` defers AI, keeps preview) + UI notice | **PASS** (logic/UI) / **BLOCKED** (real lens offline) | Transmission pauses cleanly offline while local preview remains active. |
| 11 | Camera resource release | Hook cleanup on `stop`, `pagehide`, `visibilitychange`, unmount | **PASS** (logic) | Stops every `MediaStreamTrack` and clears `srcObject`. |
| 12 | Regression of Phases 1, 2, 3.2A | 44/44 unit tests + `tsc --noEmit` + Vite build + Playwright UI | **PASS** | All existing features, profiles, usage caps, and memory categories intact. |
| 13 | Desktop (`1440×900`) & Mobile (`390×844`) HUD UI | Headless Chromium (`playwright-cli`) | **PASS** | Both Camera HUD & Full-Screen Vision verified cleanly (`overflow: false`, `Errors: 0`, `Warnings: 0`), Setup drawer & inline Text question verified, Privacy Off transitions to `Halted` / `Cam stopped`. |

---

## 5. Real-Device Android Verification Checklist

Run these directly on your Android smartphone over HTTPS:
- [ ] Install PWA from Chrome and launch standalone from home screen.
- [ ] Tap **Start Camera** and verify Android OS permission dialog appears **only** on tap.
- [ ] Verify crisp live **Rear** camera preview with zero lag.
- [ ] Tap **Rear/Front** switch button and verify mirrored **Front** camera preview opens cleanly.
- [ ] Tap **Pause** -> verify preview freezes and frame scanning stops; tap **Resume** -> verify preview continues.
- [ ] Switch between **Camera HUD** and **Full-Screen Vision** 5 times -> verify preview never flickers/restarts.
- [ ] Toggle Airplane Mode while camera is live -> verify local preview stays active and status shows `Offline · local preview OK`.
- [ ] Minimize KAREN to Android home screen and return -> verify preview recovers cleanly.
- [ ] Tap **Stop Vision** -> verify Android's green camera privacy dot turns off immediately.
- [ ] Test **Ask** (voice) and **Text question** button in Camera HUD mode after re-enabling internet.
