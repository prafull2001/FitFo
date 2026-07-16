# Private 1:1 coach↔client calls — design

**Date:** 2026-07-15  
**Status:** Approved

## Problem

FitFo has Agora-backed **1-to-many livestreams** and external booking links, plus
**1:1 chat**, but no private in-app A/V call between a coach and one client.

## Goal (v1)

- Instant in-app audio + video calls
- Coach initiates only
- Works on mobile and web for both coach and client
- Ring via in-app UI + Expo push (no CallKit / ConnectionService)

## Non-goals (v1)

- Client-initiated calls
- CallKit / Android ConnectionService
- Screen share, recording, group calls
- Piggybacking on `coaching_live_sessions` (livestream model)

## Approach

Dedicated `coaching_private_calls` table + service. Reuse Agora app credentials
and token builder; both parties get **publisher** tokens and join with Agora
**Communication** profile. Signaling is REST + short polling; push notifies the
client of an incoming ring.

## Data model

Table `coaching_private_calls`:

| Column | Notes |
|--------|--------|
| `id` | uuid PK |
| `coach_id` | FK coaches |
| `client_id` | FK coaching_clients |
| `client_profile_id` | FitFo profile (push + member auth) |
| `channel_id` | Agora channel `pc_{coach}_{short}` |
| `status` | `ringing` \| `active` \| `ended` \| `declined` \| `missed` \| `canceled` |
| `initiated_by` | always `coach` in v1 |
| `media_mode` | `video` (default) \| `audio` |
| `ringing_started_at` | for ~45s miss timeout |
| `answered_at` / `ended_at` / `ended_by` | lifecycle |
| `created_at` / `updated_at` | |

Constraint: at most one `ringing` or `active` call per coach↔client pair.

## API

| Method | Path | Who | Behavior |
|--------|------|-----|----------|
| POST | `/coaching/private-calls` | Coach | Start ring; body `{ client_id, media_mode? }` |
| GET | `/coaching/private-calls/active` | Coach or member | Current ringing/active for actor |
| GET | `/coaching/private-calls/{id}` | Participant | Status poll |
| POST | `/coaching/private-calls/{id}/answer` | Client | → active + join payload |
| POST | `/coaching/private-calls/{id}/decline` | Client | → declined |
| POST | `/coaching/private-calls/{id}/cancel` | Coach | ringing → canceled |
| POST | `/coaching/private-calls/{id}/end` | Either | active → ended |
| POST | `/coaching/private-calls/{id}/join` | Either | Re-mint token while active |

Join payload: `app_id`, `channel`, `token`, `uid`, `token_expires_at`, `call_id`,
`provider: "agora"`, `role: "publisher"`.

Lazy miss: any read of a `ringing` call older than ~45s flips to `missed`.

Auth: coach via `require_coach`; client via FitFo `require_profile_id` matching
`client_profile_id`. Entitlement required for the pair. Block start if coach
already has an active livestream.

## Signaling

1. Coach taps Call → create `ringing` → push client  
2. Both poll status ~1–2s while ringing  
3. Coach waits to join Agora until `active` (no orphan publisher)  
4. Client answers → both join Communication channel as publishers  
5. Either ends → leave Agora + `ended`

Push data: `{ type: "private_call", kind: "private-call", callId, coachId }`

## UI

- Entry: Call on coach↔client direct thread (mobile + web). Client has no outbound Call.
- Screens: outbound ringing, incoming answer/decline, active call (remote full-bleed, local PiP, mute / cam / flip / end).
- Global listener: `GET …/active` + push deep link forces incoming UI.

## Edge cases

- Second start while ringing/active → 409 with existing call  
- Permissions denied → stay in call with track off  
- Token expiry → silent re-join  
- Entitlement lapse mid-call → finish current; block new starts  
- Optional: post a short line into the direct chat thread on end/miss (coach-authored content)

## Testing

- Unit: state machine, auth, single-active constraint, miss timeout  
- Manual: coach web↔client mobile, both mobile, both web, background push, audio-only
