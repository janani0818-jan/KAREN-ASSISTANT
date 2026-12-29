# JANEX Robotics — KAREN AI
## Phase 3.2D Implementation Report
**Title**: Advanced Intelligence, Hybrid Memory, Cloud AI Orchestration & Proactive Assistance  
**Date**: 2026-12-29  
**Scope**: Milestones 3.2D.1 through 3.2D.6 (Phase 3.2E NOT started)

---

### 1. Prerequisite Verification (Phase 3.2C)
- Inspected `/PHASE_3_2C_FINAL_QA_REPORT.md` prior to implementation.
- Status: **B. READY FOR ANDROID DEVICE QA** — 0 unresolved critical/high software bugs, 76/76 unit tests passing, live API & Chromium passing.
- Physical Android 12+ Chrome-over-HTTPS testing remains **NOT TESTED** and is documented honestly as a production-acceptance requirement in Section 13.

### 2. Core Architecture Implemented
- **Memory**: Hybrid local SQLite (`data/karen.db`) + optional server-side AES-256-GCM encryption at rest (`KAREN_MEMORY_KEY` from environment, separated from DB) + authenticated Firebase Firestore sync matching existing strict `firestore.rules`.
- **AI Processing**: Centralized Cloud AI Orchestrator (`server/orchestrator.ts`) wrapping `server/ai.ts` (`gemini-3.5-flash-lite` / `gemini-helium`, server-side `GEMINI_API_KEY` only).
- **Initiative**: Pure proactive intelligence engine (`src/lib/proactiveEngine.ts`) with 5 independent user permission toggles and unconditional **Privacy Shutdown override**.

### 3. Milestone 3.2D.1 — Context Intelligence Manager
- **File**: `/src/lib/contextManager.ts` (+ `/src/lib/contextManager.test.ts`)
- Strict conversation boundary isolation (`conversationId` filter + `contextResetAt` cutoff).
- Follow-up reference classification (`prior_topic`, `visual_object`, `language_switch`, `none`).
- Visual context TTL expiration (`10 min`) and conversation context expiration (`2 hrs`).
- Multilingual switching and continuity for English (`en-US`), Tamil (`ta-IN`), and Japanese (`ja-JP`).
- Relevance-prioritized compaction (`maxMessages = 10`, `maxChars = 7000`).
- Privacy Shutdown suppresses visual context attachment unconditionally.

### 4. Milestone 3.2D.2 — Hybrid Memory Engine
- **Files**: `/server/memoryCrypto.ts`, `/src/lib/memoryManager.ts`, `/server/db.ts`, `/src/lib/cloudSync.ts`, `/.env.example`, `/src/lib/memoryManager.test.ts`
- **Encryption at Rest**: AES-256-GCM with fresh 96-bit random IV and 128-bit auth tag using `process.env.KAREN_MEMORY_KEY` (hex, base64, or passphrase ≥ 16 chars). Never stores keys in SQLite. Honestly reports `enabled: false` / `algorithm: 'none'` when `KAREN_MEMORY_KEY` is unset.
- **Honest Non-E2EE Disclosure**: Explicitly discloses that server-side AES-256-GCM is NOT client-only end-to-end encryption because the server decrypts approved memories to inject into AI prompts.
- **Retention & Expiration**: Policies `permanent`, `90d`, `30d`, `7d`, `session` (12h). Expired memories are excluded from AI context injection and cloud pushes.
- **Versioning & Conflict Resolution**: Monotonic `version` column in SQLite + deterministic `resolveMemoryConflict()` (`last_write_wins`, `prefer_local`, `prefer_cloud`) flagging genuine divergent edits.
- **Deletion Propagation & Honest Semantics**: `memory_tombstones` table queues deletions for synced records; `cloudSync.ts` propagates deletes to Firestore and confirms via `/api/memories/tombstones/confirm`. UI/API distinguish local-only deletion vs queued cloud deletion honestly.
- **Sensitive-Data Blocking**: `validateMemoryWrite()` blocks API keys, passwords, tokens, and payment/ID numbers (`HTTP 400`).
- **Schema Preservation**: Safe `ALTER TABLE` migrations preserve all existing rows; Firestore payloads match existing `firestore.rules` `hasOnly([...])` strictly.

### 5. Milestone 3.2D.3 — Cloud AI Orchestrator
- **Files**: `/server/orchestrator.ts`, `/server/ai.ts`, `/server/orchestrator.test.ts`
- Pipeline: `Interaction → Context Envelope → Active Non-Expired Memories → CloudAiOrchestrator → Cloud Reasoning Model → Validated Response`.
- Per-conversation **in-flight deduplication** (rejects identical concurrent duplicate requests with `DUPLICATE_IN_FLIGHT`).
- **Stale-response suppression** via monotonic turn sequence per conversation.
- Preserves existing Phase 3.2C `executeWithSearchFallback()` search timeout fallback (`BUG #5`) and centralized friendly error mapping (`BUG #8`).
- Response length validation bound (`32,000` chars) and lightweight in-memory diagnostics (`GET /api/orchestrator/status`, zero secrets or raw prompt logs).
- `server/ai.ts` now pulls only `listActiveContextMemories()`, excluding deleted and expired memories from prompts.

### 6. Milestone 3.2D.4 — Proactive Intelligence & Permission Controls
- **Files**: `/src/lib/proactiveEngine.ts`, `/src/lib/proactiveEngine.test.ts`
- Five independent settings toggles persisted in SQLite (`DEFAULT_SETTINGS`):
  1. `proactiveSuggestionsEnabled` (master switch, default `true`)
  2. `proactiveNotificationsEnabled` (default `false`)
  3. `proactiveRemindersEnabled` (default `true`)
  4. `proactiveProjectAssistEnabled` (default `true`)
  5. `proactiveMemoryRetrievalEnabled` (default `true`)
- **Absolute Privacy Override**: `privacyLocked === true` immediately returns `[]`, clears cached visual context, and hides due-reminder banners.
- Time-zone-aware reminder formatting (`formatReminderInTimeZone`) and ISO validation (`validateScheduledReminderIso`).
- Never activates camera/microphone or executes external actions without explicit user confirmation.

### 7. Milestone 3.2D.5 — Unified System Integration & Minimal UI Extensions
- **Backend (`/server.ts`)**:
  - Routed `/api/chat/stream` through `karenOrchestrator.orchestrateChatTurn()`.
  - Added `POST /api/conversations/:id/reset-context`.
  - Added `GET /api/memories/status`, `POST /api/memories/clear`, `POST /api/memories/tombstones/confirm`, `POST /api/memories/sync-mark`.
  - Extended `POST/PATCH/DELETE /api/memories` with retention, tags, validation, and honest `deletionPlan`.
  - Added `GET /api/proactive/suggestions` and `GET /api/orchestrator/status`.
- **Frontend (`/src/lib/api.ts`, `/src/App.tsx`, `/src/components/*`)**:
  - `MemoryView.tsx`: honest encryption & storage banner, retention selector (create & edit), `Clear all` / `Clear category` with inline confirmation, honest deletion notices, status labels (`pending sync`, `local only`, `Encrypted`, `Expired`).
  - `CloudSyncPanel.tsx`: `memorySyncEnabled` toggle, tombstone deletion propagation on Push, sync-state confirmation, and pull conflict notices.
  - `SettingsView.tsx`: 5 independent proactive permission toggles + default memory retention selector inside existing `AI configuration` tab.
  - `ConversationView.tsx`: thread-isolated `Reset context` button + dismissible proactive suggestions strip.
  - `MobileHudView.tsx`: optional `onVisualContextUpdate` callback forwarding non-duplicate observations to `App.tsx` for Vision-to-Chat continuity (cleared immediately on Privacy Shutdown).
- **Phase 3.2C Preservation**: All wake-phrase, Repeat isolation, mic revocation, speech queue, vision command, and Privacy Off behaviors remained untouched.

### 8. Files Created
- `/src/lib/contextManager.ts`
- `/src/lib/contextManager.test.ts`
- `/server/memoryCrypto.ts`
- `/src/lib/memoryManager.ts`
- `/src/lib/memoryManager.test.ts`
- `/server/orchestrator.ts`
- `/server/orchestrator.test.ts`
- `/src/lib/proactiveEngine.ts`
- `/src/lib/proactiveEngine.test.ts`
- `/PHASE_3_2D_IMPLEMENTATION_REPORT.md`
- `/PHASE_3_2D_QA_REPORT.md`

### 9. Files Modified
- `/.env.example` (added empty `KAREN_MEMORY_KEY=""` placeholder)
- `/src/types.ts`
- `/server/db.ts`
- `/server/ai.ts`
- `/server.ts`
- `/src/lib/cloudSync.ts`
- `/src/lib/api.ts`
- `/src/components/MemoryView.tsx`
- `/src/components/CloudSyncPanel.tsx`
- `/src/components/SettingsView.tsx`
- `/src/components/ConversationView.tsx`
- `/src/components/MobileHudView.tsx`
- `/src/App.tsx`

### 10. Security & Privacy Architecture Summary
- `GEMINI_API_KEY` remains strictly server-side (`process.env`).
- `KAREN_MEMORY_KEY` is strictly optional from environment (never hardcoded, never stored in SQLite).
- Sensitive credentials (API keys, passwords, tokens, card numbers) are rejected at write time on both client and server (`HTTP 400`).
- Privacy Shutdown overrides camera, microphone, visual context attachment, proactive suggestions, due-reminder banners, and background memory retrieval.
- Firestore sync strictly uses `request.auth.token.email_verified == true` and existing `hasOnly([...])` schema rules.

### 11. Known Limitations & Honest Disclosures
- `KAREN_MEMORY_KEY` is not pre-set in the container environment, so existing and newly written local SQLite records currently store plaintext (`encryption.enabled = false`) and the UI states this honestly.
- Server-side AES-256-GCM (when enabled) is NOT client-only E2EE because the server decrypts approved memories to feed Gemini prompts.
- Cloud sync requires an authenticated Google account with a verified email; unauthenticated sessions remain strictly local.
- Physical Android 12+ Chrome-over-HTTPS testing has not been performed yet.

### 12. Production Configuration Notes
1. Configure a 32-byte `KAREN_MEMORY_KEY` (64 hex chars or 32-byte base64) in production environment secrets to enable AES-256-GCM encryption at rest.
2. Keep `GEMINI_API_KEY` in server secrets only.
3. Complete physical Android 12+ device testing checklist from `/PHASE_3_2C_FINAL_QA_REPORT.md` before production rollout.

### 13. Scope Statement
- **Phase 3.2E**: NOT started.
- **UI Redesign**: None — existing dark slate/cyan design system preserved and extended cleanly.
