# Live stream moderation — profanity filter, coach mute, fixed chat box, duo co-host video

**Date:** 2026-07-11
**Status:** Approved

## Problem

FitFo coaching live streams run on Agora RTC with an HTTP-polling live chat
backed by Supabase (`coaching_live_chat_messages`). Four gaps exist today:

1. **No profanity filtering.** `_clean_chat_body()` only trims and caps length,
   so any language goes straight into chat for everyone.
2. **No way for a coach to mute a disruptive participant.** Live chat has no
   mute table or enforcement. The only tool is soft-deleting individual messages
   (web coach only; mobile coach has no delete either).
3. **Chat grows unbounded on some surfaces.** The mobile coach live chat panel
   (`CoachLiveChatPanel`) has no max height and lives inside a `ScrollView`, so
   it pushes the page down instead of scrolling internally.
4. **Duo co-hosts can't see each other.** Two coaches can co-host the same Agora
   channel and viewers already see a split grid, but each coach's broadcast UI
   subscribes only to the co-host's audio, not video.

## Goal

- Censor curse words in all live chat before they are stored/shown.
- Let a coach mute a participant (chat-only) for a chosen duration, from both
  mobile and web, with both duo co-hosts sharing one mute list.
- Make every live chat surface a fixed-height box that scrolls internally and
  stays pinned to the newest message.
- Let duo co-hosts see each other's video in their own broadcast UI.

## Decisions (from brainstorming)

- **Profanity handling:** censor banned words only (mask to `f***`, keep first
  letter), still post the rest of the message. Not block, not shadow-drop.
- **Profanity list:** a solid hardcoded built-in list of common English
  profanity/slurs. Not admin-editable in v1.
- **Mute duration:** coach picks 1h / 24h / 7d / Forever (mirrors the existing
  `coaching_chat_member_mutes` pattern). Persists across sessions.
- **Mute effect:** chat-only. Muted user can still watch and listen; when they
  try to send they get a quiet inline "You're muted" error. No scary banner.
- **Fixed chat box scope:** normalize all surfaces (mobile coach, mobile viewer,
  web) to bounded internal scroll, not just the broken one.

## Architecture

Server-side is the enforcement point for both profanity and mute, because all
clients poll the same Supabase table — filtering once at write time covers
mobile, web, and public, and can't be bypassed by a modified client.

### 1. Profanity filter

- New module `apps/api/app/services/profanity.py`:
  - Hardcoded set of banned words (common English profanity + slurs).
  - `censor(text: str) -> str`: matches whole words case-insensitively,
    tolerant of common obfuscation (interior spacing like `f u c k` and basic
    leetspeak like `sh1t`, `@` for `a`). Replaces each match with its first
    character followed by `*` for the remaining letters.
  - Pure, no I/O, unit-testable in isolation.
- Apply in `coaching_live.py` inside `_clean_chat_body()` (single choke point
  used by all three send paths), so the **censored** text is what gets stored.
  This means historical polls stay clean too.

### 2. Coach mute participants

- New table `coaching_live_chat_mutes` (SQL migration `apps/api/sql/116_*.sql`):
  ```
  id            uuid pk
  coach_id      text   -- the session/community host coach id (shared by co-hosts)
  user_id       uuid   -- muted participant profile id
  muted_by      text   -- coach id who applied it
  muted_until   timestamptz null   -- null = forever
  reason        text null
  created_at    timestamptz
  updated_at    timestamptz
  unique (coach_id, user_id)
  ```
- New service functions in `coaching_live.py` (or a small
  `coaching_live_mute.py` helper to keep the main file focused):
  - `mute_participant(coach_id, session_id, user_id, duration)` — asserts
    co-host, upserts a row with computed `muted_until`.
  - `unmute_participant(coach_id, session_id, user_id)` — asserts co-host,
    deletes the row.
  - `list_muted_participants(coach_id, session_id)` — active mutes for the
    coach, so the UI can reflect state.
  - `_is_muted(coach_id, user_id) -> bool` — active (non-expired) check.
- Enforcement: `send_chat_message` and `send_public_chat_message` call
  `_is_muted(session.coach_id, profile_id)` and raise a `muted` error when true.
  Coach sends are never muted.
- Duration is keyed to the **session's `coach_id`**, so either duo co-host can
  mute and both share the same list.

### 3. API endpoints

Coach router (`apps/api/app/routers/coaching_coach.py`, `X-Coach-Token` auth):
- `PUT  /coaching/live-sessions/{id}/mutes`  body `{ user_id, duration }`
- `DELETE /coaching/live-sessions/{id}/mutes/{user_id}`
- `GET  /coaching/live-sessions/{id}/mutes`

`duration` ∈ `{ "1h", "24h", "7d", "forever" }`. Member send endpoints surface
the `muted` error as HTTP 403 with a `muted` code.

### 4. Fixed-height chat UI

- Mobile coach `CoachLiveChatPanel.tsx`: give the `FlatList` `flex: 1` +
  `maxHeight` so it scrolls internally instead of growing the parent
  `ScrollView`; keep it pinned to newest.
- Mobile viewer `LiveChatPanel.tsx` and web `CoachLiveChatPanel` (in
  `CoachDashboard.tsx`, already `max-h-72`): verify bounded + auto-scroll to
  bottom on new messages; normalize as needed.

### 5. Mute UX (client)

- Mobile coach: long-press a chat message → action sheet "Mute this person"
  with duration options, mirroring `CoachRoomChatScreen` long-press moderation.
- Web coach dashboard: click a message's overflow/mute affordance → duration
  menu. Reuse the existing per-message row that already has Delete.
- Muted participant: send attempt returns 403 `muted`; client shows an inline
  "You're muted" notice near the composer.

### 6. Duo co-host video

- Web `apps/web/src/lib/agoraCoachLive.ts` + `CoachLiveControl`
  (`CoachDashboard.tsx`): subscribe to co-host **video** (currently audio-only)
  and render a second remote tile in the broadcast preview.
- Mobile `apps/mobile/src/screens/coach/CoachLiveBroadcast.tsx`: set
  `autoSubscribeVideo: true` and render a remote co-host `RtcSurfaceView` tile
  next to the local camera.
- No backend change — Agora channel already supports two publishers and
  viewers already render the split grid.

## Data flow

```
member send → POST chat → _is_muted? ──yes──▶ 403 muted
                              │no
                              ▼
                     _clean_chat_body (trim/cap + censor)
                              ▼
                     INSERT coaching_live_chat_messages (clean text)
                              ▼
        all clients poll GET chat (3s) → render clean text in bounded box

coach mute → PUT mutes → upsert coaching_live_chat_mutes (muted_until)
coach unmute → DELETE mutes → delete row
```

## Error handling

- Muted send: HTTP 403, body `{ "code": "muted" }`. Clients map to inline
  notice; do not crash the poll loop.
- Mute/unmute by a non-co-host coach: existing `_assert_co_host` raises →
  403/404 as today.
- Profanity censor is best-effort and never raises; an all-profanity message
  still posts as masked text (empty-after-trim still raises `empty_message` as
  today).
- Co-host video subscription failures degrade to audio-only (existing behavior),
  never break the broadcast.

## Testing

- Unit: `profanity.censor` — plain words, casing, obfuscation, clean text
  untouched, partial-word non-matches (e.g. "class" not censored).
- Backend: mute enforcement blocks a muted member send and allows after expiry;
  co-host shares mute list; coach sends bypass mute; censored text is stored.
  Extend `apps/api/tests/test_coaching_live.py`.
- Manual: mobile coach mute via long-press (1h/forever), web coach mute; muted
  member sees inline notice; chat boxes scroll internally on all three surfaces;
  two coaches see each other on mobile + web.

## Out of scope (YAGNI)

- Admin/coach-editable word lists.
- Muting a participant's Agora audio/video (audience don't publish).
- Real-time (WebSocket/Supabase Realtime) chat migration.
- Reworking the unused `reported_at` reporting stub.
