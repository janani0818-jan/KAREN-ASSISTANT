# JANEX Robotics — KAREN AI
## Phase 3.2C Full Bug Remediation Report (Milestones F1 + F2)

- **Date:** 2026-12-29
- **Scope:** Targeted remediation of all 9 verified QA bugs from `/PHASE_3_2C_QA_REPORT.md`
- **Model / Architecture:** Unchanged (`gemini-3.5-flash-lite` active, React 19 + Vite + Express + `node:sqlite` + WebSocket `/ws/hud` + PWA)
- **Readiness Decision:** **READY FOR DEVICE QA** *(NOT full Phase 3.2C PASS — physical Android hardware testing remains **NOT TESTED**)*

---

## 1. Executive Summary

All **9 verified QA bugs** (1 Critical P0, 1 High, and 7 Medium/Low safety and UX defects) from the Phase 3.2C Voice System QA report have been fixed with minimal, targeted changes. No UI redesign, feature removal, model change, or Phase 3.2D/3.2E work was performed.

Verification passed across every executable layer available in this environment:
- **Unit & Integration Tests:** **75/75 PASS** (`0` fail, `0` skipped) — all **49 baseline tests** preserved unchanged plus **26 new regression tests** in `src/lib/remediation32c.test.ts`.
- **Build & Type Check:** `compile_applet` **PASS** and `lint_applet` (`tsc --noEmit`) **PASS** with `0` errors.
- **Live API Verification:** Search-enabled `/api/chat/stream` completed via controlled single-retry fallback in **9.75s** with real AI text and zero raw `MODEL_FIRST_CHUNK_TIMEOUT` leakage; search-disabled path completed in **8.14s**; client abort left `0` orphaned assistant messages; privacy shutdown returned HTTP **`409`** with friendly messages on both `/api/transcribe` and `/api/vision/hud/analyze`.
- **Live Browser Verification (Chromium `1440×900`):** Verified **Privacy Off** disables `hud-voice-ask`, `Text question`, header `Speak` button (`Privacy Off`), and all Full-Screen Vision quick prompts, text input, voice button, and send button, with **`0` console errors and `0` warnings**.
- **Physical Android Hardware Tests:** **NOT TESTED** (see Section 8).

---

## 2. Original 9-Bug List, Root Causes & Exact Fixes

| Bug | Severity | Summary | Root Cause | Exact Fix Implemented |
| :--- | :--- | :--- | :--- | :--- |
| **#5** | **P0 Critical** | Search grounding stalled `/api/chat/stream` past 20s with `MODEL_FIRST_CHUNK_TIMEOUT`. | Single-attempt stream call waited up to ~20s with Google Search grounding enabled and no fallback path. | Added `executeWithSearchFallback()` in `src/lib/streamFallback.ts` and integrated into `runKarenStreamTurn()` in `server/ai.ts` (`searchFirstChunkTimeoutMs = 8000`, `fallbackFirstChunkTimeoutMs = 16000`). Immediately aborts stalled attempt, clears timers, calls `iterator.return()`, guards callbacks with `isActiveAttempt()`, retries **once** without search only before output begins or caller cancellation, preserves saved `enableSearchGrounding` setting, emits SSE `search_fallback` event, and includes `searchRequested` / `searchFallbackUsed` / `fallbackReason` in `done`. Wired `res.on('close')` → `turnAbortController.abort()` in `server.ts`. |
| **#6** | **High** | `Repeat that` concatenated spoken text across prior assistant turns. | Spoken transcript buffer accumulated chunks without resetting on each new turn. | Added `createSpeechTurnBuffer(maxChars = 1200)` in `src/lib/voiceLogic.ts`, integrated into `src/hooks/useVoiceEngine.ts` with `beginSpeechTurn()` and `completeSpeechTurn()` called from `src/App.tsx` on turn start/end/error/cancel. `repeatLastAnswer()` cancels overlapping playback via `stopSpeaking()` and replays only the latest completed turn. |
| **#1** | **Medium** | `"Hello KAREN."` was not consistently recognized as a wake phrase. | Wake regex patterns were inconsistent across Phase 3.1, 3.2A, 3.2C, and `matchWakeWord()`. | Added shared `LEADING_WAKE_PREFIX_REGEX`, `WAKE_ONLY_REGEX`, and `stripLeadingWakePhrase()` in `src/lib/commandSafety.ts`, adopted in `hudLogic.ts`, `standaloneLogic.ts`, and `voiceLogic.ts`. Updated `matchWakeWord()` in `src/lib/karenLogic.ts` to support `"hello/hi/okay/ok/hey (there) karen"` and bare `"karen"` anchored at utterance start, ignoring incidental mid-sentence mentions and stripping duplicate immediate wake prefixes once. |
| **#2** | **Medium** | Negated/quoted/meta phrases (e.g. `"I did not mean to say stop vision."`) could execute commands. | Keyword substring matching lacked non-command context guards and start/end anchoring. | Added `isNonCommandContext()`, `stripPoliteCommandPrefix()`, and `trimTrailingPunctuation()` in `src/lib/commandSafety.ts` and applied them across `hudLogic.ts`, `standaloneLogic.ts`, and `voiceLogic.ts`. Rejects negations, corrections, quoted references, and meta-questions while preserving genuine affirmative commands. |
| **#3** | **Medium** | Specific vision queries (e.g. `"Read this paragraph about photosynthesis."`) were flattened to generic prompts. | Command branches returned hardcoded generic questions regardless of user qualifiers. | Updated `voiceLogic.ts`, `standaloneLogic.ts`, and `hudLogic.ts` to preserve specific user wording verbatim (including Unicode/multilingual text) while keeping concise default prompts only for terse triggers (`"Describe this."`, `"Read this text."`). |
| **#4** | **Medium** | General conversational questions routed to vision analysis whenever the camera was open. | Mobile HUD defaulted utterances to frame analysis whenever a visual source existed. | Added `hasExplicitVisualContext()` in `src/lib/commandSafety.ts` and `shouldRouteToVision(rawTranscript, hasVisualSource)` in `src/lib/voiceLogic.ts`. Wired into both queued `voiceCapturedCommand` and `handleAskSubmit` in `src/components/MobileHudView.tsx` so general questions always route to `onAskConversation()`. |
| **#7** | **Medium** | Unexpected microphone permission revocation while recording left UI/recorder state stale. | No `track.onended` handler cleaned up recorder, transcription fetch, and UI state on unexpected revocation. | Added `attachTrackEndedCleanup(stream, onUnexpectedEnd)` in `src/lib/voiceLogic.ts` and wired it into `startRecorderPushToTalk()` in `src/hooks/useVoiceEngine.ts`. Detaches listeners before manual `track.stop()` in `releaseMicResources()`, aborts active transcription via `transcribeAbortRef`, resets UI state, and notifies the user with a friendly error. |
| **#8** | **Medium** | Raw internal codes (e.g. `MODEL_FIRST_CHUNK_TIMEOUT`) leaked to user-facing errors. | Endpoints and hooks forwarded raw `Error.message` strings directly to the UI. | Added centralized `src/lib/errorMessages.ts` (`formatUserFriendlyError()`, `isTimeoutError()`, `isAbortError()`, `sanitizeDiagnosticError()`). Applied across `server.ts` (`/api/vision/analyze`, `/api/vision/hud/analyze`, `/api/transcribe`, `/api/tts/stream`, `/api/chat/stream`), `server/ai.ts`, `src/hooks/useVoiceEngine.ts`, and `src/App.tsx`. Maps `MODEL_FIRST_CHUNK_TIMEOUT` → `"KAREN couldn't complete that response right now. Please try again."` and redacts keys, bearer tokens, query secrets, UPPER_SNAKE internal codes, and stack traces. |
| **#9** | **High** | Privacy shutdown did not consistently disable Ask controls or block backend STT/vision bypasses. | `privacyLocked` state was not hydrated/synced across `App.tsx` and `MobileHudView.tsx`, Ask buttons remained clickable, and `/api/transcribe` / `visionController` had bypass gaps. | Enforced `privacyLocked` in `server/integration/visionController.ts` (`setPaused(false)`, `stop()`, `analyzeFromIpWebcam()`, `analyzeProvidedFrame()`, `analyzeHudProvidedFrame()`). Added `409` enforcement on `/api/transcribe` in `server.ts`. Synced `privacyLocked` from `api.getHudConfig()` in `App.tsx` and `MobileHudView.tsx`, disabled header `Speak` button (`Privacy Off`), `hud-voice-ask`, inline text toggle/input/submit, and all Full-Screen Vision voice/text/quick-prompt controls while locked, and cleared lock only after explicit `api.hudPrivacyReset()`. |

---

## 3. Files Modified & Created

### New Files
- `src/lib/errorMessages.ts` — Centralized error mapping, timeout/abort detection, and diagnostic redaction.
- `src/lib/streamFallback.ts` — Controlled single-retry fallback controller with abort & duplicate-emission guards.
- `src/lib/commandSafety.ts` — Shared wake-phrase, negation/quote/meta-question safety, and visual-context helpers.
- `src/lib/remediation32c.test.ts` — 26 regression unit tests covering all 9 bugs.
- `PHASE_3_2C_REMEDIATION_REPORT.md` — This report.

### Modified Files
- `server/ai.ts`
- `server/integration/visionController.ts`
- `server.ts`
- `src/lib/karenLogic.ts`
- `src/lib/hudLogic.ts`
- `src/lib/standaloneLogic.ts`
- `src/lib/voiceLogic.ts`
- `src/lib/api.ts`
- `src/hooks/useVoiceEngine.ts`
- `src/types.ts`
- `src/App.tsx`
- `src/components/MobileHudView.tsx`

---

## 4. Automated Test Results

Command executed:
```bash
npx --yes tsx --test src/lib/*.test.ts server/integration/*.test.ts
```

- **Result:** **75/75 PASS** (`fail: 0`, `cancelled: 0`, `skipped: 0`, duration `2.6s`)
  - Baseline pre-existing tests: **49/49 PASS** (none weakened, skipped, or removed)
  - New regression suite (`src/lib/remediation32c.test.ts`): **26/26 PASS**
    - BUG #1: Wake greetings (`"Hello KAREN."`, `"Hello, Karen!"`, `"Hey KAREN"`, `"Hi Karen."`, `"Okay KAREN!"`, `"OK, karen"`, `"KAREN."`, `"Hello there Karen"`), incidental mention rejection, duplicate prefix stripping.
    - BUG #2: Negations, corrections, quotes, meta-questions rejected across `parseVoiceCommand32C`, `parsePhase32Command`, and `parseHudVoiceCommand`; affirmative commands preserved.
    - BUG #3: Specific prompts & Tamil Unicode prompt preserved verbatim; terse generic prompts retain concise defaults.
    - BUG #4: General chat routing returns `false` with camera open; explicit visual queries return `true`; no visual source returns `false`.
    - BUG #5: Search success on attempt 1, timeout → single fallback + abort + late-chunk ignored, max 2 attempts cap, no retry after partial output, no retry after caller abort.
    - BUG #6: 3-turn isolation, empty interrupted turn preserves last completed turn, single-utterance replacement.
    - BUG #7: Unexpected `ended` fires cleanup once across multiple tracks; manual `detach()` prevents spurious trigger.
    - BUG #8: `MODEL_FIRST_CHUNK_TIMEOUT` masked, auth/403, 429, 404, network, mic DOM errors, privacy lock, secret redaction (`AIza...`, `Bearer ...`, `?key=...`), raw `UPPER_SNAKE` and stack-trace blocking.
    - BUG #9: `visionController` blocks `setPaused(false)`, preserves lock on `stop()`, rejects IP Webcam/browser webcam/HUD frame analysis while locked, `deriveVoiceHudState()` reports `mic_disabled`.
- **Build Check (`compile_applet`):** PASS
- **Type Check (`lint_applet` / `tsc --noEmit`):** PASS (0 errors)

---

## 5. Live API & Streaming Verification Results

Executed against live server at `http://localhost:3000` (with test conversations deleted and original `enableSearchGrounding: true` restored afterward):

| Test Case | Result | Evidence |
| :--- | :--- | :--- |
| Server health & config | **PASS** | `online: true`, `aiConfigured: true`, `activeModel: "gemini-3.5-flash-lite"`, `databaseReady: true`, `enableSearchGrounding: true`, `privacyLocked: false`. |
| `POST /api/chat/stream` with **search ON** | **PASS** | HTTP `200`, elapsed **`9,752ms`**. Search stalled at `8,006ms` → emitted `search_fallback` (`{ searchDisabledForTurn: true, reason: "timeout", elapsedMs: 8006 }`) → retried once without search → streamed real response (`"Hello Janu, systems are online and ready whenever you are."`). `containsRawTimeout: false`. |
| `POST /api/chat/stream` with **search OFF** | **PASS** | HTTP `200`, elapsed **`8,139ms`**, `searchRequested: false`, `searchFallbackUsed: false`, streamed `"READY"`, `error: null`. |
| Client abort mid-stream | **PASS** | Aborted cleanly; `assistantMessagesSaved: 0` (no duplicate or orphaned assistant message). |
| Privacy lock on `/api/transcribe` | **PASS** | After `POST /api/hud/privacy-shutdown` (`200`), `POST /api/transcribe` returned **`409`**: `"Privacy shutdown is active. Resume camera access in Mobile HUD to re-enable the microphone."` |
| Privacy lock on `/api/vision/hud/analyze` | **PASS** | With valid PNG bytes while locked, returned **`409`**: `"Privacy shutdown is active. Restart the camera manually to resume."` |
| Privacy reset | **PASS** | `POST /api/hud/privacy-reset` returned `200`; `HUD_CONFIG.status.privacyLocked === false`. |
| Secret leakage check (`/api/settings`) | **PASS** | No API key / credential fields present (`hasApiKeyField: false`). |

---

## 6. Browser UI Verification Results (Headless Chromium `1440×900`)

Executed via `playwright-cli` against `http://localhost:3000`:
- **Dashboard load:** Rendered cleanly with **`0` console errors** and **`0` warnings**.
- **Mobile HUD (unlocked):** `button "Ask"` (`hud-voice-ask`), `button "Text question"`, and header `button "Activate microphone" (Speak)` all enabled; status showed `Voice ready`.
- **Mobile HUD after clicking `Privacy Off`:**
  - Header button disabled with label **`Privacy Off`** and aria-label `"Microphone disabled during privacy shutdown"`.
  - Top status badges showed **`Halted`**, **`Cam stopped`**, **`Mic disabled`**.
  - Center card showed **`Privacy Shutdown Active`**.
  - `button "Ask"` (`hud-voice-ask`) and `button "Text question"` rendered **`disabled`**.
  - Screenshot captured and inspected (`.playwright-cli/privacy-off-hud.png`).
- **Full-Screen Vision after `Privacy Off`:**
  - Quick prompts (`What am I looking at?`, `Read text`, `Explain this`), text input (`Privacy shutdown active — start camera to resume`), `Voice question`, and `Send visual question` all rendered **`disabled`**; voice indicator showed **`Mic disabled`**.
- **Cleanup:** `POST /api/hud/privacy-reset` returned unlocked state; browser closed cleanly. Console total: **Errors: 0, Warnings: 0**.

---

## 7. Security & Privacy Regression Summary

- API keys remain strictly server-side (`process.env.GEMINI_API_KEY`); never returned by `/api/settings` or client bundles.
- `sanitizeDiagnosticError()` redacts `AIza...`, `sk-...`, `Bearer ...`, and query-param tokens from server warning logs.
- `formatUserFriendlyError()` prevents raw internal constants (`MODEL_FIRST_CHUNK_TIMEOUT`), stack traces, and JSON blobs from reaching end users.
- Privacy shutdown is enforced both in the UI (disabled controls across header, Camera HUD, and Full-Screen Vision) and on the backend (`409` on `/api/transcribe`, `/api/vision/hud/analyze`, and blocked `visionController` methods).
- Parameterized SQLite queries preserved unchanged; no test conversations or locked privacy state left on disk.

---

## 8. Known Limitations, Remaining Risks & Physical Device Testing Requirements

- **Upstream Search Grounding Latency:** Google Search grounding on the current upstream model still stalls beyond 8 seconds; the controlled fallback guarantees responsive answers within ~9–10 seconds for voice/chat, but real-time grounded web facts are omitted when fallback triggers. Saved `enableSearchGrounding` remains enabled so grounding automatically resumes once upstream latency improves.
- **Voice Fallback Speed:** Without search grounding, the current live API first-response latency observed in this container was ~8.1s (variable by upstream load).
- **Physical Android 12+ Chrome-over-HTTPS Testing — NOT TESTED:**
  The following MUST be executed on real Android hardware over HTTPS before marking Phase 3.2C fully `PASSED`:
  1. Runtime camera and microphone permission grant, deny, and mid-recording revocation in Android OS Settings.
  2. Live rear/front camera switching, backgrounding/resuming, and offline preview.
  3. Live spoken commands (`"Hello KAREN."`, `"What can you do?"`, `"What am I looking at?"`, `"Describe this."`, `"Read this text."`, `"Explain this."`, `"Switch to camera HUD."`, `"Switch to full-screen vision."`, `"Stop vision."`, `"Repeat that."`, `"Stop speaking."`).
  4. Real Android acoustic echo cancellation & speaker-to-mic barge-in behavior.
  5. Tamil (`ta-IN`) and Japanese (`ja-JP`) STT/TTS quality on installed Android voice packs.
  6. Physical Privacy Off shutdown and manual restart flow with live tracks active.

---

## 9. Readiness Decision

**READY FOR DEVICE QA**

All 9 verified QA bugs are fixed, regression-tested (75/75 unit tests pass, build & TypeScript pass), live-API verified (including fallback, abort, and privacy `409` enforcement), and browser-verified with zero console errors. Full Phase 3.2C sign-off remains pending physical Android 12+ device testing over HTTPS.
