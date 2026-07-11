# Program message notes — link coach↔client messages into the program editor

**Date:** 2026-07-11
**Status:** Approved (Approach A)

## Problem

When a coach opens the program editor to build a client's next program, nothing
reminds them of what the client asked for in chat. If the client said "I want to
switch to PPLPPL with a rest day Saturday, and focus on back/triceps/chest," the
coach has to remember that or scroll back through the thread. Messages and the
program editor are only connected by navigation today — no message content flows
into program creation.

## Goal

When the coach opens the program editor for a client, surface a passive,
highlighted "From recent messages" card listing the program- and
nutrition-relevant asks the client made since the coach last built/edited their
program (e.g. "Wants PPLPPL", "Rest day Saturday", "Focus back/triceps/chest",
"Keep protein ~180g"). Each item links back to the source message.

## Decisions (from brainstorming)

- **Capture:** LLM auto-extraction (no manual pinning).
- **Behavior:** passive reminder card; coach reads and acts manually (no
  auto-apply to generation/AI-edit in v1).
- **Message window:** since the last program update — "what's new since I last
  built their program".
- **Compute:** on editor open, but cached; recompute only when new messages
  arrive or the program was updated.
- **Scope:** training + nutrition asks.
- **Traceability:** each note links back to its source message.

## Architecture (Approach A)

Dedicated endpoint + small cache table + isolated service, mirroring the
existing suggested-reply pipeline (`coaching_reply_suggest.py`).

```
ProgramsPanel.selectClient(client)
  → getClientProgramNotes(clientId)                       [web coachingApi.ts]
  → GET /coaching/clients/{id}/program-notes              [coaching_coach.py]
  → coaching_program_notes.get_program_notes(coach, id)   [service]
      ├─ resolve since_at = active program updated_at
      ├─ load direct-thread client messages after since_at
      ├─ cache fresh? → return cached notes
      └─ else llm_json.chat_json (gpt-4.1-mini) → upsert cache → return
```

### 1. Cache table

New migration `apps/api/sql/116_coaching_program_message_notes.sql`:

```sql
create table if not exists coaching_program_message_notes (
  id                uuid primary key default gen_random_uuid(),
  coach_id          uuid not null references coaching_coaches(id) on delete cascade,
  client_id         uuid not null references coaching_clients(id) on delete cascade,
  since_at          timestamptz,     -- program updated_at the extraction ran "after"
  latest_message_id uuid,            -- newest message included in this extraction
  message_count     int not null default 0,
  notes             jsonb not null default '[]'::jsonb,
  generated_at      timestamptz not null default now(),
  unique (coach_id, client_id)
);
```

One upserted row per coach+client (not history). Cache is **fresh** when stored
`latest_message_id` equals the client's current newest direct-message id AND
stored `since_at` equals the program's current `updated_at`. Otherwise
recompute.

`notes` payload shape (array):

```json
[{ "text": "Wants PPLPPL split",
   "category": "split",
   "source_message_id": "<uuid>",
   "source_excerpt": "...PPLPPL with rest day Saturday..." }]
```

Fixed categories: `split`, `schedule`, `focus`, `exercise_pref`, `injury`,
`nutrition`, `other`.

### 2. Service — `apps/api/app/services/coaching_program_notes.py`

`get_program_notes(coach, client_id) -> {notes, generated_at, stale}`:

1. Ownership check via `coaching_chat._coach_owns_client`; raise
   `PermissionError("client_not_found")` on failure.
2. Resolve `since_at` = active program `updated_at` (same program resolution the
   deep-dive uses). No program yet → `since_at = None` (consider all messages).
3. Load `coaching_chat_store.list_messages(coach_id, "direct", client_id)`; keep
   **client** messages with `created_at > since_at`.
4. Determine `latest_message_id` from the full thread's newest message.
5. If cache row matches `(latest_message_id, since_at)` → return cached notes.
6. Else call `llm_json.chat_json` (`gpt-4.1-mini`) with the extraction prompt;
   validate + clamp categories; upsert cache row; return.

Prompt rules: extract only program/nutrition-relevant asks the client actually
made; ignore small talk / status updates that imply no change; each note ≤ ~12
words; each note MUST cite the `source_message_id` it came from; return empty
array when nothing actionable. Return JSON only:
`{"notes": [{text, category, source_message_id, source_excerpt}]}`.

Reliability: reuse a per-coach rate limiter (like `coach_suggest_reply_limiter`);
best-effort context loads; LLM failure → `{notes: [], stale: true}` so the card
simply doesn't render and the editor is never blocked.

### 3. API endpoint

`coaching_coach.py`:

```
GET /coaching/clients/{client_id}/program-notes → get_program_notes(coach, client_id)
```

Returns `{ "notes": [...], "generated_at": iso8601 }`. PermissionError → 404.

Web `coachingApi.ts`: `getClientProgramNotes(clientId)` →
`{ notes: ProgramMessageNote[]; generatedAt: string | null }`.

### 4. Frontend — reminder card

New `ProgramMessageNotes` component in `ProgramEditor.tsx`, rendered in the
`ProgramsPanel` build step right column **above** `ClientContextPanel`
(around `ProgramsPanel.tsx:2808`).

- Header "From recent messages" with a subtle primary-tint highlight (same
  visual language as the "Proposed changes" banner).
- Notes grouped by category with readable labels
  (Split / Schedule / Focus / Exercise / Injury / Nutrition / Other).
- Clicking a note calls `onOpenMessage(sourceMessageId)`: switch to the messages
  view for this client and, if the thread supports scroll-to, highlight that
  message. v1 fallback: just open the thread.
- Fetched in `selectClient`, stored in `ProgramsPanel` state. Renders only when
  `notes.length > 0`; nothing shows when empty or no new messages since last
  program.

### 5. Source-message deep link

Add an optional deep-link path from programs → messages carrying a
`messageId`. Reuse the existing `CoachDashboard` view-switch wiring
(inverse of `openClientProgramEdit`). If scroll-to-message plumbing does not
already exist in `DirectClientChat`, v1 opens the thread without scroll and
scroll-to is a follow-up.

## Testing

- **API** `apps/api/tests/test_coaching_program_notes.py`: cache hit vs
  recompute (identical `latest_message_id` → no LLM call), messages filtered to
  after `since_at`, LLM failure → empty notes + stale, ownership error →
  PermissionError, category clamping to the fixed enum.
- **Web** unit test for `ProgramMessageNotes`: renders grouped notes, hides when
  empty, fires `onOpenMessage` with the source id.
- **Manual:** message a client "I want PPLPPL, rest Saturday, focus
  back/tris/chest, keep protein ~180g", open the program editor, confirm the
  card lists those items grouped correctly with working source links; reopen and
  confirm no new LLM call (cache hit) until a new message arrives.

## Out of scope (v1)

- Auto-applying asks into program generation / AI-edit.
- Manual pinning of messages.
- Mobile surface (service/endpoint are reusable later).
- Append-only note history / audit trail.
