# JANEX Robotics — KAREN AI
## Phase 3.2C: Complete Voice System QA Test Report

**Test Date:** 2026-12-29  
**Environment Tested:** Linux x64 container (4 CPU, 4 GB RAM), Node.js / Express + React 19 + SQLite + `@google/genai`, Headless Chromium (`playwright-cli`), Live `http://localhost:3000` APIs  
**Target Hardware:** Android smartphone over HTTPS (NOT present in this cloud container)  
**Strict Status Rule Applied:**
- **PASS**: Strictly verified end-to-end (note: this environment has **no physical Android phone**, so hardware/audio/device tests are marked **NOT TESTED**; server/automated/Chromium results are explicitly distinguished in Notes/Actual Result and NEVER falsely claimed as real-device passes).
- **FAIL**: Tested and did not meet expectations (real bug reproduced with evidence).
- **NOT TESTED**: No physical Android device / mic / speaker / live camera / battery evidence available.

> **Important Honesty Note:** Because the prompt's rule states *"PASS: Successfully tested on the actual device"*, every test requiring a physical Android smartphone is marked **NOT TESTED** even where automated code/API/Chromium checks succeeded. Real bugs reproduced by actual execution in this container are marked **FAIL**.

---

## A–F. Detailed QA Results Table

### 1. Microphone and Permissions
| # | Test Name | Expected Result | Actual Result | Status | Error Details / Required Fixes |
| --- | --- | --- | --- | --- | --- |
| 1.1 | Android microphone permission (prompt & grant) | OS mic dialog appears only on user tap; status updates to `Allowed` | No physical Android mic/OS in container; Chromium badge shows `Ask on tap` safely without auto-prompting | **NOT TESTED** | Requires real Android Chrome over HTTPS |
| 1.2 | Permission denied handling | Clear error message and `Mic disabled` badge; no crash | No real OS denial tested; code handles `NotAllowedError` and sets `micPermission = 'denied'` | **NOT TESTED** | Test by tapping **Block** on Android prompt |
| 1.3 | Permission revoked while app is actively recording | Recording halts immediately, `listening` clears, tracks release | **Bug found by code audit:** `useVoiceEngine.ts` updates `micPermission` badge on `onchange`, but does **not** attach `track.onended` to stop an active `MediaRecorder` if OS revokes mic mid-capture | **FAIL** | **BUG #7 (MEDIUM):** Attach `track.onended` handler on mic stream tracks inside `startRecorderPushToTalk()` to abort recording cleanly and show a clear permission-revoked message |
| 1.4 | Microphone status indicators | Clear badges for `Voice ready`, `Listening...`, `Recognising...`, `Speaking`, `Mic disabled` | Verified in Chromium: `Voice ready` → **Privacy Off** → `Mic disabled` + `Cam stopped` + `Halted` (`Errors: 0, Warnings: 0`) | **NOT TESTED** (device) | **BUG #9 (LOW):** Bottom **Ask** button (`hud-voice-ask`) stays enabled during Privacy Shutdown; disable or clear lock cleanly when tapped |
| 1.5 | Microphone stops when Stop / Mic off pressed | Active tracks stop immediately; zero audio sent after stop | Code discards chunks and calls `track.stop()`; hardware green dot verification requires phone | **NOT TESTED** | Verify Android green mic indicator turns off immediately |

### 2. Speech Recognition (Exact 11 Spoken Commands)
Executed directly against `parseVoiceCommand32C()` (`npx tsx`):

| # | Spoken Command | Expected Result | Actual Result | Status | Error Details / Required Fixes |
| --- | --- | --- | --- | --- | --- |
| 2.1 | `"Hello KAREN."` | Wake greeting (`wake_ping`) → `"Yes, I am listening."` | Returned `{ kind: "none" }` (routes to vision model when camera active instead of greeting!) | **FAIL** | **BUG #1 (MEDIUM):** `hello` missing from wake-prefix regex in `src/lib/voiceLogic.ts` and `src/lib/standaloneLogic.ts` (`(?:hey\|ok\|okay\|hi)` only). Add `hello` |
| 2.2 | `"What can you do?"` | General capability answer from conversation engine | Returned `{ kind: "none" }`. Works in chat, **but** in Mobile HUD while camera is active (`MobileHudView.tsx`), it routes to `frameManager.analyzeFrame()` instead of `/api/chat/stream` | **FAIL** | **BUG #4 (LOW):** Route non-visual general questions (like `"what can you do?"`) to `/api/chat/stream` even when camera preview is open |
| 2.3 | `"What am I looking at?"` | `vision_query` (`What am I looking at?`) | Returned `{ kind: "vision_query", label: "What am I looking at?" }` (live voice capture not tested on device) | **NOT TESTED** (device) | Parser verified; live mic STT requires Android phone |
| 2.4 | `"Describe this."` | `vision_query` (`Describe this`) | Returned `{ kind: "vision_query", label: "Describe this" }` (qualifier stripped if user says `"Describe this room carefully."`) | **NOT TESTED** (device) | **BUG #3 (MEDIUM):** Preserve user's extra words instead of replacing with static prompt |
| 2.5 | `"Read this text."` | `vision_query` (`Read this text`) | Returned `{ kind: "vision_query", label: "Read this text" }` (`"Read this text on the board."` loses `"on the board"`) | **NOT TESTED** (device) | Same **BUG #3**: pass original question when extra context is spoken |
| 2.6 | `"Explain this."` | `vision_query` (`Explain this`) | Returned `{ kind: "vision_query", label: "Explain this" }` (`"Can you explain this paragraph about photosynthesis?"` loses `"paragraph about photosynthesis"`) | **NOT TESTED** (device) | Same **BUG #3**: keep specific user phrasing |
| 2.7 | `"Switch to camera HUD."` | `set_mode: 'camera_hud'` | Returned `{ kind: "set_mode", mode: "camera_hud" }` | **NOT TESTED** (device) | Parser verified; live mic STT requires Android phone |
| 2.8 | `"Switch to full-screen vision."` | `set_mode: 'fullscreen_vision'` | Returned `{ kind: "set_mode", mode: "fullscreen_vision" }` | **NOT TESTED** (device) | Parser verified; live mic STT requires Android phone |
| 2.9 | `"Stop vision."` | `stop_vision` (with confirmation) | Returned `{ kind: "stop_vision", requiresConfirmation: true }` | **NOT TESTED** (device) | **BUG #2 (MEDIUM — false command trigger):** `"I did not mean to say stop vision."` ALSO returned `stop_vision`! Add negation/anchor guard |
| 2.10 | `"Repeat that."` | `repeat_last` | Returned `{ kind: "repeat_last" }` | **NOT TESTED** (device) | Parser verified; see **BUG #6** for multi-turn repeat concatenation |
| 2.11 | `"Stop speaking."` | `stop_speaking` | Returned `{ kind: "stop_speaking" }` | **NOT TESTED** (device) | Parser verified; live mic STT requires Android phone |
| 2.12 | Silent WAV STT (`POST /api/transcribe`) | Returns `200`, empty text `""`, no hallucination | Measured: `200` in **850ms**, `{"text":""}` | **NOT TESTED** (device) | Server STT API verified on silence; bad base64/empty/bad MIME all returned `400` cleanly |

### 3. Text-to-Speech
| # | Test Name | Expected Result | Actual Result | Status | Error Details / Required Fixes |
| --- | --- | --- | --- | --- | --- |
| 3.1 | English TTS (`POST /api/tts/stream`, `en-US`) | Streams valid PCM audio quickly | Measured: `200`, **1191ms total**, **30 chunks**, **158,080 b64 bytes** (`~118.6 KB` PCM) | **NOT TESTED** (device) | Server generation succeeded; speaker clarity requires phone |
| 3.2 | Empty TTS validation | Rejects with `400` | Measured: `400` `{"error":"Text is required for speech synthesis."}` | **NOT TESTED** (device) | Server validation works cleanly |
| 3.3 | Repeat previous response | Repeats only the **latest** AI response | **Bug found by code audit:** `enqueueSpeech()` appends to `lastSpokenTextRef.current` across turns without clearing on `sendMessage()` in `App.tsx`, concatenating up to 1,200 chars of **prior turns** | **FAIL** | **BUG #6 (HIGH):** Reset `lastSpokenTextRef.current = ''` at the start of each new assistant turn in `App.tsx` / `useVoiceEngine.ts` |
| 3.4 | Stop / non-overlapping speech / sync | Immediate stop, no overlapping audio | `stopSpeaking()` increments `ttsGenerationRef`, aborts SSE, stops nodes, cancels `speechSynthesis` | **NOT TESTED** (device) | Real speaker playback/sync requires phone |

### 4. Two-Way Voice Conversation
| # | Test Name | Expected Result | Actual Result | Status | Error Details / Required Fixes |
| --- | --- | --- | --- | --- | --- |
| 4.1 | Multi-turn live chat (`/api/chat/stream`) with saved settings | Fast AI response + preserved follow-up context | **5 out of 5 consecutive turns TIMED OUT** at **20,008–20,020ms** with raw error `MODEL_FIRST_CHUNK_TIMEOUT`! | **FAIL** | **BUG #5 (CRITICAL / P0):** User's live DB setting has `enableSearchGrounding: true` + `thinkingLevel: "high"`. Direct SDK isolation proved: `low_no_search` = **2320ms OK**, `high_no_search` = **3490ms OK**, `low_with_search` = **TIMEOUT >10s**, `high_with_search` = **TIMEOUT >10s**. Also map `MODEL_FIRST_CHUNK_TIMEOUT` to a friendly error message (**BUG #8**) and auto-retry without `google_search` if search stalls |

### 5. Camera + Voice Integration
| # | Test Name | Expected Result | Actual Result | Status | Error Details / Required Fixes |
| --- | --- | --- | --- | --- | --- |
| 5.1 | Camera HUD + Full-Screen Vision voice controls & continuity | Single persistent `<video>`, preview doesn't restart on voice/mode switch | Chromium verified UI, badges, mode switch, Privacy Off (`Errors: 0`). No physical camera lens in container | **NOT TESTED** | Requires real Android smartphone camera + voice test |

### 6. Interruption and Audio Control
| # | Test Name | Expected Result | Actual Result | Status | Error Details / Required Fixes |
| --- | --- | --- | --- | --- | --- |
| 6.1 | Self-echo guard (`isLikelySelfEcho`) | Suppresses speaker feedback, allows real barge-in | Verified in Node: exact echo (`0ms`) → `true`, `1500ms` → `true`, `2500ms` → `false`, barge-in `"stop speaking and tell me the time"` → `false`. Live acoustic test not possible | **NOT TESTED** (device) | Needs real speaker-to-mic acoustic test on Android |
| 6.2 | Interrupt button / pause / resume | Stops audio immediately, opens mic | Code/UI wired; live audio behavior requires phone | **NOT TESTED** | Requires real Android speaker & mic |

### 7. Language Testing
| # | Test Name | Expected Result | Actual Result | Status | Error Details / Required Fixes |
| --- | --- | --- | --- | --- | --- |
| 7.1 | English (`en-US`) | STT & TTS work naturally | Server TTS OK (`1191ms`, 30 chunks); live English speech untested | **NOT TESTED** (device) | Verify on Android device |
| 7.2 | Tamil (`ta-IN`) | Works only if provider supports; honest warning shown | Server TTS generated **24 chunks / 113,280 b64 bytes in 1018ms**; Chromium UI verified amber warning `"Device verification required..."` | **NOT TESTED** (device) | Accent/pronunciation & Android STT pack must be verified on phone |
| 7.3 | Japanese (`ja-JP`) | Works only if provider supports; honest warning shown | Server TTS generated **19 chunks / 81,920 b64 bytes in 1164ms**; Chromium UI verified amber warning `"Device verification required..."` | **NOT TESTED** (device) | Accent/pronunciation & Android STT pack must be verified on phone |

### 8. Network and Failure Tests
| # | Test Name | Expected Result | Actual Result | Status | Error Details / Required Fixes |
| --- | --- | --- | --- | --- | --- |
| 8.1 | AI search-grounding stall/timeout handling | Graceful error or retry without search | Returns raw internal string `MODEL_FIRST_CHUNK_TIMEOUT` after 20s | **FAIL** | **BUG #8 (MEDIUM):** Return friendly error + fallback retry without `google_search` tool when stalled |
| 8.2 | Slow internet / disconnected / STT down / TTS down / reconnect | Useful errors, no crashes | `deriveVoiceHudState` transitions cleanly to `Connection lost`; browser TTS fallback exists; real airplane-mode toggle untested | **NOT TESTED** | Test on Android with Airplane Mode & throttled cellular |

### 9. Privacy and Security
| # | Test Name | Expected Result | Actual Result | Status | Error Details / Required Fixes |
| --- | --- | --- | --- | --- | --- |
| 9.1 | No hidden recording / no raw audio stored / no API key leaks | `store: false`, no disk audio writes, no keys in client/logs | Code audit confirmed: zero `writeFile`, zero `store: true`, `GEMINI_API_KEY` strictly server-side, zero console leaks (`Errors: 0, Warnings: 0`) | **NOT TESTED** (device) | Android OS privacy-indicator check still needs physical phone |

### 10. Performance (Measured Values Only — Zero Invented Numbers)
| Metric | Measured Value (Container / API) | Notes |
| --- | --- | --- |
| STT silent WAV (`POST /api/transcribe`) | **850 ms** (`200`, `""`) | Container server → Gemini API |
| TTS English (`en-US`, 30 chunks) | **1,191 ms** total | `158,080` base64 bytes PCM |
| TTS Tamil (`ta-IN`, 24 chunks) | **1,018 ms** total | `113,280` base64 bytes PCM |
| TTS Japanese (`ja-JP`, 19 chunks) | **1,164 ms** total | `81,920` base64 bytes PCM |
| AI chat (`low`, search **OFF**) | **2,320 ms** first chunk / **2,384 ms** total | Direct SDK test (`gemini-3.5-flash-lite`) |
| AI chat (`high`, search **OFF**) | **3,490 ms** first chunk / **3,495 ms** total | Direct SDK test (`gemini-3.5-flash-lite`) |
| AI chat (`low` or `high`, search **ON**) | **TIMEOUT (>10,000 ms / 20,008–20,020 ms)** | **FAIL** — live default setting currently hangs! |
| Container host resources | 4 CPU cores, 4 GB RAM (`22%` used), DB `4 KB` | Linux container (NOT Android phone) |
| Camera smoothness / Android RAM / CPU / Battery | **NOT TESTED** | Requires physical Android smartphone |

### 11. Regression Test
- Automated unit suite (`src/lib/*.test.ts` + `server/integration/*.test.ts`): **49/49 PASS** (`1588ms`).
- Existing Phase 1, 2, 3.2A, 3.2B APIs (`/api/status`, `/api/usage`, `/api/vision/status`, `/api/hud/config`, `/api/system`) all healthy and laptop-independent.
- Physical Android regression of Phases 3.2A/3.2B/3.2C: **NOT TESTED** (no Android device).

---

## Final Summary

1. **Overall Phase 3.2C Status:** **NOT READY YET (FAIL due to 1 critical live-chat timeout bug + 8 verified code/logic defects; physical Android device QA also NOT TESTED).**
2. **Critical Bugs Found (Actual Execution Evidence):**
   - **BUG #5 (CRITICAL / P0):** `enableSearchGrounding: true` on `gemini-3.5-flash-lite` causes `/api/chat/stream` to hang and hit `MODEL_FIRST_CHUNK_TIMEOUT` (5/5 consecutive 20s timeouts). Direct SDK test confirmed `search: false` works in **2.3–3.5s**.
   - **BUG #6 (HIGH):** `enqueueSpeech()` appends to `lastSpokenTextRef` across turns without clearing on a new reply, causing **Repeat** to replay concatenated prior answers.
   - **BUG #1 (MEDIUM):** `"Hello KAREN."` returns `kind: "none"` because `hello` is missing from the wake-prefix regex.
   - **BUG #2 (MEDIUM):** Negated phrases like `"I did not mean to say stop vision."` falsely trigger `stop_vision` confirmation.
   - **BUG #3 (MEDIUM):** Over-greedy vision regexes replace detailed user prompts (e.g. `"explain this paragraph about photosynthesis"`) with generic boilerplate.
   - **BUG #7 (MEDIUM):** Missing `track.onended` listener on live `MediaStreamTrack` if Android revokes mic permission mid-recording.
   - **BUG #8 (MEDIUM):** Raw internal error `MODEL_FIRST_CHUNK_TIMEOUT` surfaced directly to users instead of a friendly message / non-search fallback.
   - **BUG #4 (LOW):** Non-visual general questions (like `"What can you do?"`) route to vision analysis instead of chat when camera preview is open in Mobile HUD.
   - **BUG #9 (LOW):** **Ask** button (`hud-voice-ask`) stays enabled during **Privacy Shutdown Active**.
3. **Recommended Fixes (in priority order):**
   1. Fix `server/ai.ts` & `server.ts`: auto-retry without `google_search` when search grounding stalls, map `MODEL_FIRST_CHUNK_TIMEOUT` to a clear user-facing message, and default `enableSearchGrounding: false` (or warn clearly) for fast voice turns.
   2. Reset `lastSpokenTextRef.current = ''` at the start of every new turn before streaming `enqueueSpeech()`.
   3. Update `parseVoiceCommand32C()` / `parsePhase32Command()` to include `hello`, guard against negated clauses (`don't`, `didn't`, `not`, `mean to`), preserve specific user qualifiers on vision queries, and route general capability questions to `/api/chat/stream`.
   4. Attach `track.onended` inside `startRecorderPushToTalk()` to stop recording cleanly on mid-session revocation.
   5. Disable `hud-voice-ask` (or show clear unlock prompt) while `privacyShutdownActive` is true.
4. **Actual Android Device Testing Requirements:**
   - Physical Android phone (Android 12+ recommended) with Chrome over HTTPS (hosted shared/dev URL or USB `adb reverse`).
   - Human testing of: OS mic permission grant/deny/mid-recording revoke, real English/Tamil/Japanese speech, speaker clarity & acoustic echo/barge-in, dual rear/front camera + live voice, Airplane Mode recovery, green camera/mic privacy dots, CPU/RAM/battery drain.
5. **Ready for Integration with Phase 3.2D?** **NO** — fix **BUG #5** (critical search-grounding chat timeout) and **BUG #6, #1, #2, #3, #7, #8** first, then complete real Android device testing before moving to Phase 3.2D.

*No application code was rebuilt or modified during this QA pass, and Phase 3.2E was NOT started.*
