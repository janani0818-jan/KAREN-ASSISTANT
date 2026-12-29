# JANEX Robotics — KAREN AI
## Android Mobile Readiness & PWA Enablement Report

- **Report Date:** 2026-12-29
- **Project:** JANEX Robotics — KAREN AI
- **Architecture Determination:** **Web Application** (React 19 + TypeScript + Vite 8 + Express + `node:sqlite` + Firebase Auth/Firestore + `@google/genai` Interactions API). **Not** a native Android (Kotlin/Java/Gradle) project.
- **Mobile Enablement Path:** Enhanced the existing application in-place into a compliant, responsive **mobile-first Progressive Web App (PWA)** without rebuilding or removing any features.
- **Target Android HTTPS URL:** `https://ais-pre-snjtjitgxzgw6rffrt6wb2-367702790209.asia-southeast1.run.app`
- **Development URL:** `https://ais-dev-snjtjitgxzgw6rffrt6wb2-367702790209.asia-southeast1.run.app`
- **Active Model:** `gemini-3.5-flash-lite` (unchanged)
- **Phase 3.2E Status:** **NOT STARTED**
- **Overall Status:** **READY FOR PHYSICAL ANDROID INSTALL & DEVICE QA** *(Software, PWA manifest, service worker, icons, and mobile viewport verified; physical Android 12+ hardware testing remains **NOT TESTED** — see `/PHASE_3_2C_ANDROID_DEVICE_QA_CHECKLIST.md`)*

---

## 1. Existing Architecture Inspection Summary

| Layer | Existing Technology | Mobile / Android Readiness |
| :--- | :--- | :--- |
| **Frontend UI** | React 19 + TypeScript + Tailwind CSS v4 + Vite 8 | Responsive dark cyan UI; upgraded with thumb-friendly Android bottom navigation bar (`lg:hidden`), safe-area insets, and visible offline/error banners. |
| **PWA / Offline Shell** | `vite-plugin-pwa` (Workbox `autoUpdate`) + `src/lib/offlineCache.ts` | Generates `dist/sw.js` and `dist/manifest.webmanifest` with `NetworkOnly` for `/api/`, `CacheFirst` for Google Fonts, and read-only `localStorage` archive of approved memories, notes, and chat titles. |
| **Backend API** | Express (`server.ts`) + WebSocket `/ws/hud` | Unchanged (except adding `id: '/'` to the dev manifest JSON response). All AI calls, transcription, vision, TTS, and SQLite memory live on the server. |
| **AI & Memory** | `@google/genai` + `server/orchestrator.ts` + `node:sqlite` + optional Firebase Firestore sync | All Phase 3.2D work preserved intact (`data/karen.db`, context manager, hybrid memory manager, proactive engine, privacy shutdown override). |
| **Native Android Wrapper** | None in repository | Optional future **Capacitor / TWA** path only if screen-off foreground-service wake-word is required later. |

---

## 2. Requirements Compliance Matrix (All 12 Requirements)

| # | Requirement | Status | Verified Evidence / Honest Notes |
| :---: | :--- | :---: | :--- |
| **1** | Responsive mobile-first PWA | **READY (Software Verified)** | Added fixed Android bottom nav (`Home`, `Chat`, `HUD`, `Vision`, `Memory`) with safe-area padding; Playwright `390×844` verified `scrollWidth: 390 === innerWidth: 390` on Dashboard & Mobile HUD. |
| **2** | App manifest, icons, standalone install support | **READY (Software Verified)** | Manifest has `id: '/'`, `name`, `short_name: "KAREN AI"` (8 chars), `display: "standalone"`, `start_url: "/"`, `scope: "/"`, `theme_color: "#070b12"`, `background_color: "#070b12"`. Icons verified: `icon.svg`, `apple-touch-icon.png` (`180×180`), `pwa-192x192.png` (`192×192`), `pwa-512x512.png` (`512×512`), `pwa-maskable-512x512.png` (`512×512`, full safe-zone margin). Single `<link rel="manifest">` verified in both dev and `dist/index.html`. In-app `PWAInstallButton` wired for Android `beforeinstallprompt`, standalone suppression, and iOS instructions modal. |
| **3** | Optimize interface for Android phones | **READY (Software Verified)** | Added `env(safe-area-inset-top)` header clearance, `env(safe-area-inset-bottom)` bottom bar clearance, `pb-24 lg:pb-6` content clearance, `overscroll-behavior-y: contain`, and `-webkit-tap-highlight-color: transparent`. |
| **4** | Voice chat, camera vision, HUD, and memory accessible on mobile | **READY (Software Verified)** | Direct 1-tap access via mobile bottom tab bar (`Chat`, `HUD`, `Vision`, `Memory`, `Home`) plus full hamburger drawer (`Organiser`, `Voice`, `Settings`) and header `Speak` button. |
| **5** | Request mic & camera permissions only on user activation | **READY (Verified in Code & Browser)** | Neither `useVoiceEngine.ts` nor `useMobileCameraEngine.ts` calls `getUserMedia` on mount. Camera prompts only on tapping **Start Camera**; mic prompts only on tapping **Speak** / voice PTT. |
| **6** | Preserve all backend APIs, cloud AI & Phase 3.2D work | **VERIFIED** | Zero backend API routes, AI logic, Firestore rules, Phase 3.2C core modules, or Phase 3.2D features removed or altered. Full regression suite passed **`96 / 96`**. |
| **7** | Keep API credentials on the server | **VERIFIED** | `GEMINI_API_KEY` and optional `KAREN_MEMORY_KEY` stay strictly server-side in `process.env`; never bundled in client code or exposed in `/api/settings` or UI. |
| **8** | Clear permission, connection, and error indicators | **READY (Software Verified)** | Header shows `Speak` / `Listening` / `Transcribing` / `Privacy Off`, plus `Offline` badge (now visible on `<640px` phones). Mobile HUD shows `AI Live`, `Cam off`, `Voice ready`, permission state, and live track count. Added visible **Offline mode banner** and **dismissible error banner** at the app shell level. |
| **9** | Works over HTTPS | **VERIFIED (Hosted URL)** | Hosted shared URL uses HTTPS (`https://ais-pre-snjtjitgxzgw6rffrt6wb2-367702790209.asia-southeast1.run.app`), required by Android Chrome for `getUserMedia`, service worker registration, and PWA install prompts. |
| **10** | Graceful handling of network disconnection | **READY (Software Verified)** | `useOnlineStatus` drives live `Offline` header badge + full offline banner; `offlineCache.ts` keeps approved memories, notes, and chat titles readable offline; local camera preview operates without internet; `/api/*` uses `NetworkOnly` in Workbox so stale API errors are never cached; friendly error messages prevent raw timeouts. |
| **11** | Never silently record audio/video or capture in background | **VERIFIED** | `visibilitychange` handlers in `useVoiceEngine.ts` and `useMobileCameraEngine.ts` stop/release capture when backgrounded; **Privacy Off** immediately kills mic/cam tracks and locks `/api/transcribe` & `/api/vision/hud/analyze` with HTTP `409`. |
| **12** | Honest background wake-word limitation | **HONESTLY DISCLOSED** | **Background/screen-off wake-word is NOT supported in web browsers or PWAs on Android** due to Android OS foreground-service and battery rules. Foreground wake-phrase listening requires the tab to stay open and active (`VoiceSettingsView` states this explicitly). Do **not** claim background wake-word works. |

---

## 3. Changes Made in This Mobile Enablement Pass

All edits were strictly surgical and limited to PWA compliance, mobile navigation, and status visibility:

1. **`/vite.config.ts`** — Added `id: '/'` to the Web App Manifest, added Workbox `CacheFirst` runtime caching for `fonts.googleapis.com` and `fonts.gstatic.com`, and added a dev-only (`apply: 'serve'`) `transformIndexHtml` hook to inject `/manifest.webmanifest` during development without duplicating it in production builds.
2. **`/server.ts`** — Added `id: '/'` to the dev-mode `/manifest.webmanifest` response (1 line; zero API or business-logic changes).
3. **`/index.html`** — Confirmed single clean manifest injection (removed static tag after verifying `vite-plugin-pwa` injects it automatically in `dist/index.html`).
4. **`/src/hooks/usePWAInstall.ts`** — Added `isIOS` detection and `matchMedia('(display-mode: standalone)')` change listener alongside the existing Chromium `beforeinstallprompt` / `appinstalled` lifecycle.
5. **`/src/components/PWAInstallButton.tsx`** — Updated compact Android Chrome install trigger (`Install` / `Install App`), kept automatic suppression in standalone mode, and added an accessible non-native modal with manual instructions for iOS Safari.
6. **`/src/index.css`** — Added `overscroll-behavior-y: contain` and `-webkit-tap-highlight-color: transparent` for cleaner standalone Android touch behavior.
7. **`/src/App.tsx`** — Added fixed bottom navigation bar (`lg:hidden`) with safe-area bottom inset for `Home`, `Chat`, `HUD`, `Vision`, and `Memory`; added safe-area top inset on header; made the `Offline` header badge text visible on narrow screens; added persistent offline status banner and dismissible app-level error banner; added `pb-24 lg:pb-6` on `<main>`.

---

## 4. Verification Results

| Check | Result | Evidence |
| :--- | :---: | :--- |
| Automated unit & integration tests | **96 / 96 PASS** | `npx --yes tsx --test src/lib/*.test.ts server/integration/*.test.ts server/*.test.ts` (`0` fail, `0` skipped, `3,638 ms`) |
| Production build (`compile_applet`) | **PASS** | `dist/index.html`, `dist/manifest.webmanifest`, `dist/sw.js`, `dist/registerSW.js`, `dist/server.mjs` generated |
| TypeScript check (`lint_applet`) | **PASS** | `tsc --noEmit` — `0` errors |
| Production manifest deduplication | **PASS** | `dist/index.html` contains exactly `1` `<link rel="manifest">` tag |
| Production Workbox caching | **PASS** | `dist/sw.js` contains `google-fonts-cache`, `gstatic-fonts-cache`, and `NetworkOnly` for `/api/` |
| Live dev manifest & icon assets | **PASS** | `/manifest.webmanifest` returns `id: "/"`, `display: "standalone"`; all 5 icons return HTTP `200` |
| Mobile viewport visual check (`390×844`) | **PASS** | Playwright Chromium verified Dashboard & Mobile HUD via bottom nav tap (`scrollWidth: 390`, `innerWidth: 390`, `manifestLinks: 1`, `hasBottomNav: true`, console `Errors: 0, Warnings: 0`) |
| Physical Android 12+ install & hardware tests | **NOT TESTED** | Pending real device testing via `/PHASE_3_2C_ANDROID_DEVICE_QA_CHECKLIST.md` |

---

## 5. How to Install & Test on Your Android Smartphone

1. Open **Google Chrome** on your Android 12+ phone and navigate to:
   `https://ais-pre-snjtjitgxzgw6rffrt6wb2-367702790209.asia-southeast1.run.app`
2. Tap the in-app **Install** button in the top bar when it appears (or open Chrome menu **⋮ → Install app / Add to Home screen**).
3. Launch **KAREN AI** from your Android home screen so it opens in full-screen **standalone** mode (no browser address bar).
4. Use the bottom navigation bar to move between **Home**, **Chat**, **HUD**, **Vision**, and **Memory**; use the top-left menu **☰** for **Organiser**, **Voice**, and **Settings**.
5. Execute the **36 core F4 physical device tests** (plus optional Cloud Sync & Encryption Key checks) in `/PHASE_3_2C_ANDROID_DEVICE_QA_CHECKLIST.md` and record real observations.

---

## 6. Known Limitations & Unchanged Pending Items

- **Physical Android Hardware QA:** All 36 tests in `/PHASE_3_2C_ANDROID_DEVICE_QA_CHECKLIST.md` remain **`NOT TESTED`** until run on a real Android phone.
- **No Screen-Off Wake-Word in Web/PWA:** Always-on background listening while the screen is off requires packaging as a native Android APK (e.g., Capacitor or Trusted Web Activity with an explicit `FOREGROUND_SERVICE_MICROPHONE` service and notification).
- **Dev vs Production Service Worker:** Workbox `sw.js` runs in the compiled production build (`npm run build && npm start`); dev mode skips SW registration to prevent stale-cache debugging issues, while still serving the manifest link and JSON cleanly.
- **`KAREN_MEMORY_KEY` Secret:** Still unset in this environment (local SQLite memory remains plaintext and is honestly disclosed in the Memory view banner until configured in deployment environment secrets).
- **Phase 3.2C / 3.2D Cloud Sync & Upstream Latency:** Live Google Sign-In Firestore round-trip testing remains pending; upstream Google Search grounding stalls past `8 s` and cleanly falls back to a single non-search reply.
- **Phase 3.2E:** **Not started** and gated on real-device Android QA completion and certification sign-off.
