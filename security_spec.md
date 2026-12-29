# KAREN AI Phase 3.2 — Firestore Security Specification

## Data Invariants
1. Every document lives strictly under `/users/{userId}` and carries an immutable `ownerId` matching `request.auth.uid`.
2. Unauthenticated users and unverified email accounts (`email_verified != true`) are denied all reads and writes.
3. No user can read, list, modify, or delete another user's profile, memories, notes, conversations, messages, or sync state.
4. No shadow/unknown fields are accepted on create (`hasOnly`) or update (`affectedKeys().hasOnly(...)`).
5. Every string field enforces strict `.size()` caps, every list (`tags`) is bounded to `<= 8` entries with first-element type validation, and every path/foreign ID matches `^[a-zA-Z0-9_\\-]+$`.
6. Creation timestamps (`createdAt`) and update timestamps (`updatedAt`) must equal `request.time`; `ownerId` and `createdAt` are immutable after creation.
7. Raw camera images, audio recordings, and `GEMINI_API_KEY` secrets are never stored in Firestore.

## Dirty Dozen Adversarial Payloads (all must be DENIED)
1. Unauthenticated read of `/users/u1/memories/m1` -> `PERMISSION_DENIED`.
2. Verified user `u2` reading `/users/u1/profile/main` (PII leak attempt) -> `PERMISSION_DENIED`.
3. Verified user `u1` creating `/users/u1/memories/m1` with `ownerId: "u2"` (identity spoofing) -> `PERMISSION_DENIED`.
4. Unverified email user (`email_verified: false`) writing `/users/u1/notes/n1` -> `PERMISSION_DENIED`.
5. Creating `/users/u1/memories/m1` with extra shadow field `{ isAdmin: true }` -> `PERMISSION_DENIED`.
6. Updating `/users/u1/memories/m1` to change `ownerId` or `createdAt` -> `PERMISSION_DENIED`.
7. Creating `/users/u1/notes/n1` with invalid document ID containing spaces or > 128 chars -> `PERMISSION_DENIED`.
8. Creating `/users/u1/notes/n1` with `tags` array of 9 items or non-string first element -> `PERMISSION_DENIED`.
9. Creating `/users/u1/profile/main` with `dailySpendLimitUsd: 999999` or negative value -> `PERMISSION_DENIED`.
10. Creating `/users/u1/memories/m1` with forged client `createdAt` timestamp != `request.time` -> `PERMISSION_DENIED`.
11. Listing `/users/u2/conversations` as user `u1` -> `PERMISSION_DENIED`.
12. Creating `/users/u1/conversations/c1/messages/msg1` pointing to a nonexistent parent conversation `c1` or mismatched `conversationId` -> `PERMISSION_DENIED`.
