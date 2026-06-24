# Coach Hub — Design

Date: 2026-06-24
Status: Approved (pending spec review)

## Goal

Turn the mobile Coaching tab into a private **Coach Hub** for users who have
active coaching access. Today the screen leads with "Find more coaches" + a
generic brief. For a paying member it should lead with their coach and four
member actions:

1. **Weekly Check-In** — once-per-week photo + weight + notes, with a countdown.
2. **Live Coaching Calls** — entitlement-gated lives (scheduled / live / replay) + ask questions.
3. **Member Community** — group chat with everyone subscribed to that coach.
4. **Direct Message** — private coach ↔ client thread.

Discovery moves to a small card at the bottom. Users with **no** active access
keep today's discovery-first screen.

## Constraints / non-goals

- Do **not** remove or change entitlement/purchase/claim logic
  (`coaching_entitlements.access_active` stays the single source of truth).
- Do **not** break coach discovery (`GET /coaching/coaches`) or coach profile pages.
- The existing program/workouts + intake flow stay reachable from the hub.
- No native video. Lives use an external `join_url` / `replay_url`.
- Chat reuses the existing Whop integration; no new chat backend tables.

## Decisions (confirmed)

- Scope: **everything real** — all 4 subsystems with working backend + tests.
- Program display: **kept**, reachable from the hub.
- Weekly check-in: **new `coaching_checkins` weekly table** (not the existing daily one).
- Mobile chat: **add `react-native-webview`** and embed Whop's `ChatElement`.
- Lives: **coach create + client view**, external `join_url`; no native video.

## What already exists (reused, not rebuilt)

- **Mobile**: Expo app, tab-state navigation in `App.tsx` (no Expo Router).
  `apps/mobile/src/screens/CoachingScreen.tsx` is today's tab. API client is
  `apps/mobile/src/lib/api.ts`. Theme orange `#FF6F22` in `src/theme.ts`.
  `expo-image-picker` + `expo-video` already installed; `react-native-webview` is NOT.
- **Backend**: FastAPI, Supabase Postgres, raw-SQL migrations in `apps/api/sql/`
  (`if not exists`, numbered; latest is `052_*`). Client auth dependency
  `require_profile_id` (`apps/api/app/routers/deps.py`).
- **Entitlements**: `coaching_entitlements` (`profile_id`, `coach_id`, `offer_id`,
  `client_id`, `access_active`) — the access gate. `coaching_clients` carries the
  roster row linked by `profile_id`.
- **Whop chat**: `app/services/whop_chat.py` (token mint, channel create) +
  `app/services/coaching_chat.py` (rooms, coach token). Currently **coach-side only**
  (`require_coach`). Web renders via `@whop/embedded-components-react-js` `ChatElement`
  with `{ channelId }`. `coaching_chat_rooms` table holds `whop_experience_id` +
  `whop_channel_id` per room. Coaches already store `whop_user_id`.
- **Storage**: `supabase_db.upload_bytes_to_storage(...)` (used by coach avatar upload).
- **Community membership**: `attach_entitlement_to_profile` already adds new clients
  to the coach's default community (`coaching_community.ensure_default_community`).
- **Existing daily check-in** (`coaching_daily_checkins`) — left untouched.

## Backend

### Migrations (new, idempotent)

- `053_coaching_weekly_checkins.sql` — `coaching_checkins`:
  - `id uuid pk default gen_random_uuid()`
  - `entitlement_id uuid` (fk `coaching_entitlements`)
  - `client_id uuid` (fk `coaching_clients`)
  - `coach_id uuid` (fk `coaching_coaches`)
  - `profile_id uuid`
  - `weight numeric`
  - `notes text`
  - `photo_urls jsonb not null default '[]'::jsonb`
  - `week_start_date date not null` (Monday of the calendar week, UTC)
  - `submitted_at timestamptz`
  - `created_at`, `updated_at timestamptz default now()`
  - **unique (client_id, week_start_date)** → once-per-week enforcement.
  - index `(coach_id, week_start_date desc)` for coach dashboards later.
- `054_coaching_live_sessions.sql`:
  - `coaching_live_sessions`: `id, coach_id, offer_id null, title, description,
    scheduled_start_at, scheduled_end_at, status text check in
    (scheduled,live,ended,cancelled) default 'scheduled', join_url, replay_url,
    created_at, updated_at`. index `(coach_id, scheduled_start_at)`.
  - `coaching_live_questions`: `id, session_id (fk), client_id, profile_id,
    body text, answer_body text null, answered_at timestamptz null, created_at`.
    index `(session_id, created_at)`.
- `055_coaching_client_whop.sql` — `alter table coaching_clients add column if not
  exists whop_user_id text;` (mirrors the coach column for client chat tokens).

### Entitlement gate (shared helper)

`coaching_client.get_active_entitlements(profile_id)` → list of active rows
(`access_active = true`), each joined to coach + offer.
`coaching_client.require_entitlement(profile_id, coach_id)` → returns the active
entitlement for that coach or raises `PermissionError` (→ HTTP 403) when none.
Every new client endpoint below calls this before doing work.

### Weekly check-in — `coaching_client.py` router (`/coaching/client`)

Week math (helper `week_start(d)` = Monday 00:00 UTC; `next_open = week_start + 7d`;
`due_at = week_start + 7d` i.e. end of the calendar week; `days_left =
ceil(due_at - now)`).

- `GET /checkins/status?coach_id=` →
  `{ week_start_date, submitted_this_week: bool, due_at, next_opens_at,
     days_left, last_checkin: {id, week_start_date, submitted_at, weight}|null }`.
- `POST /checkins` (multipart/form-data): `coach_id`, `weight`, `notes`,
  `photos[]` (image files). Uploads each photo via
  `supabase_db.upload_bytes_to_storage` → `photo_urls`. Inserts a row for the
  current `week_start_date`. Returns the created check-in. On unique-violation
  (already submitted this week) → HTTP **409** `already_submitted`.
- `GET /checkins/{id}` → full detail (entitlement-scoped: 404 if not the caller's).

### Live sessions

Client (`coaching_live.py`, `/coaching/client`, `require_profile_id` + entitlement):
- `GET /live-sessions?coach_id=` → `{ sessions: [...] }` ordered by start;
  derived `status` surfaces `live` (now within start/end), `scheduled`,
  `replay` (ended + `replay_url`), filtered to non-cancelled.
- `POST /live-sessions/{id}/questions` `{ body }` → creates a question (gated to the
  session's coach entitlement).
- `GET /live-sessions/{id}/questions` → list (member sees own + answered; coach view
  is the dashboard's concern).

Coach (added to `coaching_coach.py`, `require_coach`):
- `POST /coaching/live-sessions` `{ title, description?, scheduled_start_at,
  scheduled_end_at?, offer_id?, join_url?, replay_url?, status? }` → create.
- `GET /coaching/live-sessions` → the coach's sessions.
- `PATCH /coaching/live-sessions/{id}` → update status / urls.

### Client chat (Whop) — `coaching_client_chat.py` (`/coaching/client/chat`)

New service `coaching_client_chat.py`:
- `ensure_client_whop_user(client)` — mirror of `ensure_coach_whop_user`; enrol the
  client as a Whop connected account, persist `coaching_clients.whop_user_id`.
- `mint_client_chat_token(profile_id)` — ensure identity, then
  `whop_chat.create_access_token`.
- `get_or_create_community_room(coach_id, offer_id)` — one `coaching_chat_rooms`
  row with `room_type='community'` per coach (per offer if offers differ);
  create the Whop channel via `whop_chat.create_chat_channel` on first use.
- `get_or_create_direct_room(coach_id, client_id)` — `room_type='private'`,
  `client_id` set, one per coach-client; creates Whop channel on first use.

Router (gated `require_profile_id` + entitlement):
- `GET /config` → `{ enabled }` (`whop_chat.is_configured()`).
- `POST /token` → `{ token }`.
- `POST /community/open` `{ coach_id }` → `{ room_id, whop_channel_id }`.
- `POST /direct/open` `{ coach_id }` → `{ room_id, whop_channel_id }`.

Whop errors normalize to HTTP like the coach router (503 unconfigured, 502 upstream).

### Hub aggregator — `GET /coaching/client/hub`

Single payload (matches the requested shape):

```ts
{
  activeEntitlements: [{
    id, coach: { id, name, handle, avatarUrl? }, offer?: { id, title },
    checkIn: { submittedThisWeek, dueAt, nextOpensAt?, lastSubmittedAt?, daysLeft },
    communityRoom: { id?, unreadCount? },
    directRoom: { id?, unreadCount? },
    live: { status: "none"|"scheduled"|"live"|"replay", title?, scheduledStartAt?,
            joinUrl?, replayUrl?, questionCount? },
  }]
}
```

`unreadCount` is best-effort/optional (Whop doesn't cheaply expose it server-side;
omit for now, leave the field for later). Rooms are returned only if already
created — actual create happens lazily on first open to avoid N Whop calls per hub load.

## Mobile

### Data layer — `apps/mobile/src/lib/api.ts`

New typed functions + response types:
`getCoachingHub`, `getWeeklyCheckInStatus`, `submitWeeklyCheckIn`
(multipart with photos), `getCoachLiveSessions`, `askLiveQuestion`,
`getClientChatToken`, `openCommunityRoom`, `openDirectRoom`.

### Components — `apps/mobile/src/components/coachhub/`

- `CoachHub.tsx` — orchestrator: header (`{Coach} Coaching` / `Active member •
  Private coaching access`, or `Your Coaching` + selector when multiple), renders
  the four cards in order, then `CoachProfileMiniCard`, then a small discover card.
- `WeeklyCheckInCard.tsx` — most prominent. Not-submitted: `Due in X days`/`Due today`
  badge + CTA `Start check-in →`. Submitted: `Submitted` badge + `View check-in →`.
- `LiveCoachingCard.tsx` — states none/scheduled/live/replay with the spec's
  badges/buttons; `live` state styled urgent (orange glow).
- `CommunityChatCard.tsx` — `Open community →`.
- `DirectCoachMessageCard.tsx` — `Message {Coach} →`.
- `CoachProfileMiniCard.tsx` — `Your Coach` + name/@handle + `View coaching profile →`.
- `DiscoverMoreCard.tsx` — small secondary card → existing discovery.

All use `theme.colors.primary` (orange), existing radii/typography. No long
paragraphs; no awkward truncation (cards size to content, `numberOfLines` tuned).

### Sub-views (within the coaching tab, local view-state like the existing intake modal)

- `WeeklyCheckInScreen.tsx` — weight input, notes, photo picker (`expo-image-picker`),
  submit → `submitWeeklyCheckIn`; shows detail in `View check-in` mode.
- `LiveSessionsScreen.tsx` — list of sessions + `Ask question` composer.
- `CoachChatScreen.tsx` — a `WebView` (`react-native-webview`, **new dep**) loading an
  inline HTML page that pulls `@whop/embedded-components-vanilla-js` from CDN and
  renders the channel with the minted token + `whop_channel_id`. Used for both
  community and direct (different channelId). Empty/loading/error states + retry.

### Screen wiring — `CoachingScreen.tsx` / `App.tsx`

`CoachingScreen` calls `getCoachingHub` on mount: if `activeEntitlements.length > 0`
render `CoachHub`; else render today's discovery-first content (unchanged path).
Navigation actions: `Start check-in` → check-in sub-view; `Open community`/`Message
coach` → chat sub-view; `Join live` → open `joinUrl` (Linking) or live screen;
`Ask question` → live screen composer; `View coaching profile` → existing coach
profile route; `Discover more coaches` → existing discovery. Loading/error/retry
on the hub fetch.

## Tests (backend — `unittest` + `TestClient`, mock-Supabase pattern)

- `test_coaching_checkins.py` — status (none submitted → due, days_left); submit →
  row + `submitted_this_week`; second submit same week → 409; `GET /{id}` scoping;
  no-entitlement → 403.
- `test_coaching_live.py` — list filtered/derived status; ask question gated by
  entitlement; coach create.
- `test_coaching_client_chat.py` — entitlement gate; token mint (Whop mocked);
  community/direct room get-or-create idempotent.
- `test_coaching_hub.py` — aggregator returns the documented shape for 0 / 1 / 2
  active entitlements.

## Edge cases

- No active access → discovery-first (unchanged).
- One coach → single hub. Multiple → hub-card list + selector.
- Check-in already submitted → CTA switches to `View check-in`.
- No scheduled live → useful empty state (`No live scheduled` + `View schedule`).
- Whop unconfigured (503) → chat cards show a graceful "chat unavailable" state.
- API failure → loading/error states with retry.

## Acceptance criteria

- Paid user lands on a coach-focused hub, not discovery.
- Weekly check-in shows due timer + correct submitted/not-submitted state; submit
  persists weight + notes + photos; once-per-week enforced (409).
- Community + direct chat navigable and rendering real Whop channels.
- Live card shows scheduled/live/replay + ask-question.
- All client endpoints entitlement-gated.
- Discovery still present, secondary, at the bottom.
- No TypeScript errors; no broken navigation; migrations + backend tests included.
