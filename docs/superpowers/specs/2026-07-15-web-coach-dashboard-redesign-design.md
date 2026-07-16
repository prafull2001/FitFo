# Web Coach Dashboard Redesign — design

**Date:** 2026-07-15  
**Source:** Claude Design handoff `FitFo Coach Dashboard.dc.html`  
**Bundle:** `docs/design/fitfo-coaching-dashboard/`  
**Surface:** web coach ops — `/coaching/dashboard` (`apps/web`)  
**Approach:** extract shell + per-view components (Approach 2); full visual/IA match (scope C)

## Goal

Rebuild the desktop coach dashboard so it matches the Claude Design prototype
pixel-for-pixel in chrome, density, and information hierarchy — while keeping
real coaching API data and existing deep-link behavior. Do not ship prototype
mock names/stats as production content.

## Non-goals

- Mobile `CoachShell` / `CoachDashboardScreen` (separate product surface)
- Admin `/admin/coaching/*`
- Greenfield backend for every design field (prefer empty/partial UI when data
  does not exist yet; only add endpoints when a phase is blocked)
- Copying the prototype’s internal HTML/JS structure into React

## Decision

Replace the layout and view chrome of today’s monolith
(`apps/web/src/components/coaching/CoachDashboard.tsx`, ~4.8k lines) with a
modular dashboard under `apps/web/src/components/coaching/dashboard/`.

`CoachDashboard.tsx` becomes a thin orchestrator: session, overview/roster
fetch, URL deep links, and callbacks into the shell. Each major view and the
client profile/drawer live in their own files.

## Visual system

From the design file (read CSS/inline styles; do not rely on screenshots):

| Token | Value |
|-------|--------|
| Page bg | `#000` |
| Sidebar / drawer bg | `#0a0a0b` |
| Elevated / card | `#151517`, `#101012`, `#0d0d0e` |
| Borders | `rgba(255,255,255,0.08)` (and `0.05`–`0.1` variants) |
| Text primary | `#f5f5f4` |
| Text secondary | `#a1a1aa` / `#71717a` / `#52525b` |
| Accent | `#ff5a14` (hover/link `#ff8a4c` / `#ff6a2c`) |
| Font | Satoshi (Regular/Medium/Bold/Black) — already under `apps/web/public/fonts` if present; otherwise load from handoff assets |
| Radius | ~9–14px controls/cards |
| Sidebar width | `224px` |
| Top bar height | `60px` |
| Client drawer width | `460px` |

Health / status colors: green `#34d399`, yellow `#fbbf24`, red `#f87171`,
orange accent tags, muted gray for paused/waiting.

## Information architecture

### Sidebar

| Design label | Internal view key | Existing backend / panel |
|--------------|-------------------|---------------------------|
| Today | `today` | Overview / attention queue (was `overview`) |
| Inbox | `inbox` | Messages (`CoachMessagesPanel`) |
| Clients | `clients` | Client roster |
| Plans | `plans` | Programs / plan review (`ProgramsPanel`) |
| Calls | `calls` | Live / calls UI |
| Brain | `brain` | `CreatorBrainPanel` (feature-flagged) |
| Growth | `growth` | Referral / leads (fold `/coaching/referrals` content) |
| Profile | `profile` | Settings (was `settings`) |

Badges on Inbox / Clients / Plans use real unread / at-risk / pending-review
counts when available.

### Main chrome

- Top bar: view title (empty for Today and Client Profile), optional Clients
  search + “Add client”, notification bell, coach chip (initials + name).
- Client profile is a full main-column view (not a modal), with sticky tab nav.
- Client drawer is a right slide-over (`z-index` above content) for quick glance
  from Today / Clients; primary CTA opens full profile or the relevant action.

### Client profile tabs

`Overview · Check-ins · Progress · Plan · Workouts · Nutrition · Messages · Notes · Activity`

Map to existing panels/data where possible:

- Overview — attention + goal + latest check-in + recent workouts summary
- Check-ins — existing check-in review UI
- Progress — weight / photos / measurements / PRs (partial OK)
- Plan — program assignment / editor entry
- Workouts — workout logs
- Nutrition — `ClientDietPanel` / nutrition targets
- Messages — jump into or embed DM for this client
- Notes — coach notes
- Activity — timeline of recent events (compose from available events; empty
  state if sparse)

Legacy tabs (Intake / About / Logs / etc.) are absorbed into the new set; do
not leave dead duplicate tab labels in the redesigned chrome.

## Architecture

```
CoachDashboard (orchestrator)
  └─ CoachDashboardShell
       ├─ Sidebar (nav + coach brand)
       ├─ TopBar
       ├─ View body:
       │    TodayPanel | ClientsPanel | PlansPanel | InboxPanel |
       │    CallsPanel | GrowthPanel | BrainPanel | ProfilePanel |
       │    ClientProfilePage
       └─ ClientDrawer (portal / fixed overlay)
```

New files (indicative):

```
apps/web/src/components/coaching/dashboard/
  CoachDashboardShell.tsx
  dashboardTheme.ts          # tokens + shared classNames / style helpers
  navConfig.ts
  TodayPanel.tsx
  ClientsPanel.tsx
  PlansPanel.tsx
  InboxPanel.tsx             # may wrap CoachMessagesPanel
  CallsPanel.tsx
  GrowthPanel.tsx
  BrainPanel.tsx             # wraps CreatorBrainPanel
  ProfilePanel.tsx
  ClientProfilePage.tsx
  ClientDrawer.tsx
  HealthBadge.tsx
  AttentionRow.tsx
```

Reuse existing domain panels (`ProgramsPanel`, `CoachMessagesPanel`,
`CreatorBrainPanel`, `ClientDietPanel`, intake, workout log detail) behind the
new chrome rather than rewriting business logic.

## Data rules

1. **Real data only** in production UI. Prototype clients (Anastasia Dell, etc.)
   are design fixtures — never hardcode them into the app.
2. Prefer deriving “Needs your attention” and “Clients at risk” from existing
   overview / roster / plan-review / unread / billing / check-in signals already
   used in `CoachOverviewPanel` and related APIs.
3. If a design field has no API (e.g. some Activity filters, measurement deltas),
   render the layout with an honest empty or “—” state — do not invent numbers.
4. Preserve deep links:
   - `?view=` mapped to new view keys (`overview` → `today`, `messages` →
     `inbox`, `programs` → `plans`, `settings` → `profile`; accept both old and
     new during transition)
   - `?client_id=` + `?tab=` open `ClientProfilePage` on the mapped tab
   - plan review deep links continue to land in Plans

## Phased delivery

Each phase is mergeable and demoable on `/coaching/dashboard`.

| Phase | Deliverable |
|-------|-------------|
| 1 | Shell + sidebar IA + tokens; route existing panels through new nav keys |
| 2 | Today panel + Clients table + Client drawer |
| 3 | Client profile page (all tabs chrome; wire existing subpanels) |
| 4 | Plans / Inbox / Calls visual restyle (keep domain logic) |
| 5 | Growth (referrals/leads in-shell) + Brain + Profile |
| 6 | Monolith cleanup; delete dead layout; dual-key URL aliases only if still needed |

## Error handling & empty states

- Overview / roster load failure: keep existing retry patterns in the orchestrator.
- Empty attention queue: calm empty card (“You’re clear”) — not mock rows.
- Drawer without a selected client: closed.
- Feature-flagged Brain: hide nav item when disabled (same as today).

## Testing

- Manual: walk every sidebar view, open a client from Clients and Today, open
  drawer vs full profile, verify deep links (`client_id`, `view`, plan review).
- Smoke: TypeScript build for `apps/web`; no new lint errors in touched files.
- No requirement for pixel snapshot tests in v1; visual QA against the HTML
  source in `docs/design/fitfo-coaching-dashboard/project/`.

## Success criteria

- Sidebar labels/order and dark visual language match the design.
- Today, Clients, Plans, Inbox, Calls, Growth, Brain, Profile are reachable and
  not stubs.
- Client profile tabs match the design set and open real data where available.
- Client drawer matches the 460px design and does not replace full profile.
- No regression on messaging, plan review, live calls, or add-client flows.
- Monolith is reduced to orchestration; new UI lives under `dashboard/`.
