# Coach Dashboard Simplification (mobile Home tab)

**Date:** 2026-07-11
**Source:** Claude Design project "Coach Dashboard Redesign.dc.html" + explicit direction:
the dashboard must be radically simple, centered on three coach jobs — **go live,
respond to messages, approve programs**. Coaches don't care about inactive/paid
breakdowns on the home screen.

## Decision

Rewrite `apps/mobile/src/screens/CoachDashboardScreen.tsx` (the Home tab inside
`CoachShell`) using the design file's visual language (theme dark palette,
Satoshi/Clash Display, orange accent, rounded 14–18px cards, simple tappable rows).
The other tabs (Programs, Calls, Inbox, Profile) already exist and handle the deep
flows; Home becomes a launcher into them.

## Home layout (top to bottom)

1. **Header** — "Overview" in Clash Display, notification bell (unread dot +
   dropdown panel, unchanged routing to check-ins/plan reviews). Sign-out icon
   removed (Profile tab already has sign out); add-client button later removed
   by the owner.
1b. **Launch checklist (centerpiece, added 2026-07-11)** — `LaunchChecklistCard`
   renders `overview.launch_calendar` as a simple checklist: LAUNCH CHECKLIST
   kicker + done/total, progress bar, "N steps left to fully launch". Unchecked
   steps sit on top; tapping one checks it and it drops to the bottom crossed
   out (tap again to undo). Optimistic toggle via
   `completeLaunchCalendarTask`/`uncompleteLaunchCalendarTask`; server response
   is authoritative. Replaces the old heavyweight `LaunchCalendarCard`
   (dates/captions/tips), which is now unused.
2. **Go live hero card** — full-width accent card. Idle: "Go live · Start a live
   session for your clients". When `getCurrentLive` reports `status === "live"`:
   live dot, "You're live · N watching", button reads "Return to live".
   Tap → Calls tab (`onGoLive`).
3. **Messages card** — header "Messages" with total-unread badge
   (`stats.unread_messages`), tap header → Inbox tab (`onOpenInbox`). Up to 3 rows
   of loaded clients with unread messages (name + message preview + count badge);
   tap row → opens that DM directly (`onOpenClientChat`). Empty: "You're all
   caught up."
4. **Approve programs card** — header "Approve programs" with pending-count badge
   from `listPlanReviews`, tap header → Programs tab (`onOpenPrograms`). Up to 3
   rows (client name + program name · weeks); tap row →
   `onOpenPlanReview(client_id)` which opens that review in the Programs tab
   (existing `CoachShell.openPlanReview` flow). Empty: "Nothing waiting for
   approval."
5. **Clients list** — minimal rows only (avatar initial, name, unread badge,
   chevron) → client profile (`onOpenClient`). Existing infinite-scroll pagination
   kept. No adherence %, no nudge pills, no inactive warnings.

## Removed from Home

Stats row (Signups/Paid/Clients/At risk), leads / launch signups section,
inactive-clients re-engagement card and "Nudge" pills, launch calendar card,
community channels section, auto-welcome banner, sign-out header icon.

## Behaviors kept invisibly (no UI, no regressions)

- `sendAutoWelcome` fire-and-forget on load (+ `applyWelcomeSentToClients` state
  update) — new clients still get welcomed automatically.
- `syncLaunchCalendarReminders` effect driven by `overview.launch_calendar` —
  local reminders still schedule/cancel.
- Notification deep links (weekly check-in → checkins tab, plan review → Programs
  review, etc.).
- Live status + pending reviews silently re-poll every 60s so the hero card and
  approval badge don't go stale while the tab stays mounted; pull-to-refresh
  reloads everything.

## Wiring changes (`CoachShell.tsx`)

- New dashboard props: `onGoLive` → `setTab("calls")`, `onOpenInbox` →
  `setTab("inbox")`, `onOpenPrograms` → `setTab("programs")`,
  `onOpenClientChat(client)` → `setTab("inbox") + setChatClient(client)`.
- Dropped dashboard props: `onSignOut`, `onReengageClient` (and CoachShell's
  now-unused `handleReengageClient` + Clipboard import).
- `listPlanReviews` / `getCurrentLive` failures are non-fatal: cards render their
  empty states, roster errors alone surface the retry UI.

## Out of scope

Other coach tabs, the design file's bottom-sheet interactions (real screens
already exist for those flows), light-theme redesign (styles derive from theme
tokens so light mode keeps working).
