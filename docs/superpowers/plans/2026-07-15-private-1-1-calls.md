# Private 1:1 Calls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship instant coach-initiated in-app A/V calls (mobile + web) on Agora Communication channels with push + poll ringing.

**Architecture:** New `coaching_private_calls` table and service; REST signaling; Expo push for incoming ring; separate call UIs that join Agora as publishers (not livestream audience).

**Tech Stack:** FastAPI, Supabase, Agora RTC token builder, react-native-agora, agora-rtc-sdk-ng, Expo push.

## Global Constraints

- Coach initiates only; client answers/declines/ends.
- No CallKit / ConnectionService in v1.
- Do not reuse `coaching_live_sessions` for private calls.
- Both sides use Agora Communication profile + publisher tokens.
- Ring timeout ~45s → `missed` (lazy on read).
- Block start if coach already has an active livestream.

---

### Task 1: SQL migration

**Files:**
- Create: `apps/api/sql/147_coaching_private_calls.sql`

- [ ] **Step 1: Add table + indexes + RLS revoke**

```sql
create table if not exists public.coaching_private_calls (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaching_coaches(id) on delete cascade,
  client_id uuid not null references public.coaching_clients(id) on delete cascade,
  client_profile_id uuid not null,
  channel_id text not null,
  status text not null default 'ringing'
    check (status in ('ringing','active','ended','declined','missed','canceled')),
  initiated_by text not null default 'coach',
  media_mode text not null default 'video'
    check (media_mode in ('video','audio')),
  ringing_started_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz,
  ended_by text check (ended_by is null or ended_by in ('coach','client','system')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists coaching_private_calls_one_open_per_pair
  on public.coaching_private_calls (coach_id, client_id)
  where status in ('ringing', 'active');

create index if not exists coaching_private_calls_client_profile_open_idx
  on public.coaching_private_calls (client_profile_id)
  where status in ('ringing', 'active');

create index if not exists coaching_private_calls_coach_open_idx
  on public.coaching_private_calls (coach_id)
  where status in ('ringing', 'active');

alter table public.coaching_private_calls enable row level security;
alter table public.coaching_private_calls force row level security;
revoke all on public.coaching_private_calls from anon, authenticated;
```

- [ ] **Step 2: Commit** `sql: add coaching_private_calls`

---

### Task 2: Service + notification + tests

**Files:**
- Create: `apps/api/app/services/coaching_private_calls.py`
- Modify: `apps/api/app/services/coaching_notifications.py` (add `notify_private_call_ringing`)
- Create: `apps/api/tests/test_coaching_private_calls.py`

**Interfaces:**
- Produces: `start_call(coach_id, client_id, media_mode=...)`, `get_call`, `get_active_for_coach`, `get_active_for_profile`, `answer_call`, `decline_call`, `cancel_call`, `end_call`, `join_call`, `_maybe_miss`

Reuse `_agora_token` / `_uid_for` patterns from `coaching_live.py` (publisher role for both). Resolve `client_profile_id` from entitlement. Raise `PermissionError`, `LookupError`, `ValueError` (`call_busy` / `call_not_ringing` / `call_not_active`), `RuntimeError` for Agora config.

- [ ] **Step 1: Write failing unit tests** for start→answer→end, decline, cancel, miss timeout, busy 409, wrong profile forbidden
- [ ] **Step 2: Implement service + push helper**
- [ ] **Step 3: Run** `cd apps/api && python -m pytest tests/test_coaching_private_calls.py -v`
- [ ] **Step 4: Commit** `feat: private call service + tests`

---

### Task 3: HTTP routers

**Files:**
- Create: `apps/api/app/routers/coaching_private_calls.py`
- Modify: `apps/api/app/main.py` (include router)
- Optionally add coach aliases under `/coaching/...` consistent with existing coach token auth

Paths as in design. Map exceptions to 403/404/409/503.

- [ ] **Step 1: Implement router + register**
- [ ] **Step 2: Add HTTP tests with TestClient** (coach start, client answer)
- [ ] **Step 3: Commit** `feat: private call HTTP endpoints`

---

### Task 4: Mobile API + Agora call session UI

**Files:**
- Modify: `apps/mobile/src/lib/coachApi.ts` — coach call helpers
- Modify: `apps/mobile/src/lib/api.ts` — member call helpers
- Create: `apps/mobile/src/lib/privateCallTypes.ts`
- Create: `apps/mobile/src/components/calls/PrivateCallSession.tsx` (Communication profile engine)
- Create: `apps/mobile/src/components/calls/PrivateCallOverlay.tsx` (ringing / incoming / active)
- Modify: `apps/mobile/src/screens/coach/CoachChatScreen.tsx` — Call button
- Modify: `apps/mobile/src/components/coachhub/NativeCoachChatScreen.tsx` — listen for incoming (client has no outbound)
- Modify: `apps/mobile/App.tsx` — handle `kind: private-call` push + mount global overlay

- [ ] **Step 1: API helpers**
- [ ] **Step 2: PrivateCallSession + overlay**
- [ ] **Step 3: Wire coach chat Call + App push/deep link**
- [ ] **Step 4: Commit** `feat: mobile private call UI`

---

### Task 5: Web API + UI

**Files:**
- Modify: `apps/web/src/lib/coachingApi.ts` — private call helpers
- Create: `apps/web/src/lib/agoraPrivateCall.ts`
- Create: `apps/web/src/components/calls/PrivateCallOverlay.tsx`
- Modify: `apps/web/src/components/coaching/CoachMessagesPanel.tsx` — Call on direct thread
- Wire member-facing web if a client chat surface exists; otherwise coach web + member mobile is primary path, with member web overlay when logged into web app with profile JWT

- [ ] **Step 1: coachingApi helpers + agoraPrivateCall**
- [ ] **Step 2: Overlay + Call button on DirectThread**
- [ ] **Step 3: Commit** `feat: web private call UI`

---

### Task 6: Verify

- [ ] Run API tests
- [ ] Smoke-check types / imports
- [ ] Note SQL `147` must be applied on Supabase before staging QA
