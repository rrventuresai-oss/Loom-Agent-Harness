# Security Specification (Phase 0 — Payload-First TDD)

## 1. Data Invariants
1. **Strict Owner Isolation**: Every document under `/users/{userId}` and its subcollections (`projects`, `memories`, `skills`, `workflows`, `vault`, `agents`, `agents/{agentId}/files`, `runs`, `telegramBridges`, `scheduledTasks`) can only be read, listed, created, updated, or deleted by the authenticated, email-verified user (`request.auth.token.email_verified == true`) whose `request.auth.uid == userId` (with per-instance `ALLOWED_EMAIL` enforced on the backend).
2. **Master Gate Existence**: No subcollection record (`memories`, `skills`, `workflows`, `vault`, `agents`, `runs`) may be created unless `/users/{userId}` exists, and no `AgentComputerFile` may be created unless its parent `/users/{userId}/agents/{agentId}` exists.
3. **Immutable Ownership & Timestamps**: `ownerId`/`uid` and `createdAt` can never be altered after creation. `createdAt` on create and `updatedAt` on create/update must strictly equal `request.time`.
4. **No Shadow Fields**: Every `create` enforces both `hasAll(...)` and `hasOnly(...)`; every `update` uses action-based `affectedKeys().hasOnly(...)` combined with `isValid[Entity](incoming())`.
5. **Terminal State Locking**: Once an `AgentRun` reaches `status == 'completed'` or `status == 'failed'`, execution trace fields (`response`, `steps`, `status`, `durationMs`, etc.) cannot be altered; only renaming the run `title` (`affectedKeys().hasOnly(['title', 'updatedAt'])`) is permitted.
6. **Bounded Strings & Arrays**: Every string enforces explicit `.size()` ceilings matching `firebase-blueprint.json`; every array enforces explicit `.size() <= MAX` and first-element type validation.
7. **Path Variable Hardening**: Single-document operations validate `isValidId(userId)` and `isValidId(docId)` against `^[a-zA-Z0-9_\-]+$` (max 128 chars).

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)

1. **Identity Spoofing on Create (Memory)**: Authenticated user `uidA` tries to create `/users/uidA/memories/mem1` with `ownerId: "uidB"`.
2. **Cross-Tenant Read (Vault)**: Authenticated user `uidA` tries to read `/users/uidB/vault/entry1`.
3. **Unverified Email Write**: Authenticated user with `email_verified: false` tries to create `/users/uidA/skills/sk1`.
4. **Shadow Field Injection (UserProfile)**: User `uidA` creates `/users/uidA` with extra ghost field `isAdmin: true`.
5. **Client-Spoofed Timestamp**: User `uidA` creates `/users/uidA/memories/mem2` with `createdAt: Timestamp(2020-01-01)` instead of `request.time`.
6. **Immutable Field Mutation**: User `uidA` updates `/users/uidA/skills/sk1` changing `ownerId` or `createdAt`.
7. **Terminal State Violation (AgentRun)**: User `uidA` updates `/users/uidA/runs/run1` whose existing `status` is `'completed'`.
8. **ID Poisoning Attack**: User `uidA` attempts to create `/users/uidA/memories/bad..id$with/chars` or a 200-char ID.
9. **Denial-of-Wallet Oversized String**: User `uidA` creates `/users/uidA/memories/mem3` with `content` length > 8000 characters.
10. **Array Overflow / Type Poisoning**: User `uidA` creates `/users/uidA/memories/mem4` with `tags` containing 15 items or `tags: [12345]`.
11. **Invalid Enum Value**: User `uidA` creates `/users/uidA/vault/v1` with `authMethod: "plaintext_password"` (not in allowlist).
12. **Orphaned Subcollection Write**: User `uidA` attempts to create `/users/uidA/vault/v2` when parent `/users/uidA` does not exist.
