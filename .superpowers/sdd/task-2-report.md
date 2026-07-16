# Task 2 Report: Shell + wire orchestrator (Phase 1 chrome)

## Status: Complete

Branch: `feature/web-coach-dashboard-redesign`
Commit: `7129b220` — "Wire coach dashboard shell with new nav IA."

## What was built

### New files
- `apps/web/src/components/coaching/dashboard/DashboardSidebar.tsx` — 224px
  sidebar consuming `NavSection[]` from `navConfig`. Active row uses
  `dash.navActive` (`#1f1f22` bg), idle uses `dash.navIdle`. Icon color is
  `DASHBOARD.accent` when active, `DASHBOARD.textMuted` when idle. Badge
  pills: accent tone = black text on `#ff5a14`, danger tone = `DASHBOARD.red`
  on `DASHBOARD.redBg`. Logo is `/vector-no-bg.png` + coach name, matching the
  existing (pre-redesign) sidebar and the `.dc.html` reference. Supports
  `showClose`/`onClose` for the mobile drawer variant.
- `apps/web/src/components/coaching/dashboard/DashboardTopBar.tsx` — 60px top
  bar (`dash.topBar`). Renders title, an optional client search + "Add
  client" button (only when `showClientSearch`), a `notifications` slot
  (reactNode), and a coach avatar/name button that calls
  `onOpenProfileMenu`. Added an optional `onMenuClick` prop (hamburger,
  mobile-only) not explicitly in the brief's prose list, needed to preserve
  the existing mobile-nav UX — flagged below as a minor scope note.
- `apps/web/src/components/coaching/dashboard/CoachDashboardShell.tsx` —
  matches the brief's exact prop type. Sets `--accent: #ff5a14` on the root,
  renders the desktop sidebar (`hidden md:block`) and manages its own
  internal mobile-drawer open state (not exposed as a prop, since the brief's
  `CoachDashboardShellProps` has no such field — the optional `drawer` prop
  is left as a generic pass-through overlay slot for future use, e.g. a
  Phase‑2 client drawer). Title is derived internally from
  `VIEW_TITLES[view]`.
- `apps/web/src/components/coaching/dashboard/GrowthPlaceholder.tsx` — thin
  placeholder ("Growth is coming in Phase 5") per the brief's preferred
  option; `ReferralDashboard` was not wrapped because it isn't used
  elsewhere in `CoachDashboard.tsx` today and needs coach handle/email props
  that don't map cleanly onto the authenticated-coach growth view yet.
- Added `.scrollarea` thin-scrollbar utility to `globals.css` (mirrors the
  `.dc.html` reference; the app had no equivalent global class yet, only the
  narrower `.fo-scroll`).

### Modified: `CoachDashboard.tsx`
- Removed the local `type View` union, the hand-rolled `NavItem`/`NavSection`
  types, `navSections`/`navLabels` construction, and `renderSidebar` — all
  replaced by `buildNavSections(...)` (Task 1) + `<CoachDashboardShell>`.
- `useState<DashboardView>("today")` replaces `useState<View>("overview")`.
- Remapped every `setView(...)` call site: `"overview"→"today"`,
  `"programs"→"plans"` (×3), `"messages"→"inbox"`, `"settings"→"profile"`.
  `"clients"`, `"calls"`, `"brain"` were unchanged; `"growth"` is new.
- URL sync: replaced the single-shot `viewParam === "programs"` check with
  `normalizeViewParam(viewParam)`, so both legacy (`overview`, `programs`,
  `messages`, `settings`) and new keys resolve on load — gated by a new
  `deepLinkResolved` state so it only applies once (previously the effect
  re-ran on every cohort refresh because its dependency `openClientProfile`
  changes identity on every `overview` update; generalizing the check to
  *any* view param would have made that pre-existing quirk visibly reset the
  open client profile / clients-view search on every background refresh, so
  I added the guard). A second effect writes `viewToSearchParam(view)` back
  to the URL via `history.replaceState` whenever `view` changes (no router
  dependency added, consistent with the file's existing `window.location`
  based approach — there was no `next/navigation` usage anywhere in this
  file before).
- Body routing: `today` → `PersonalWelcomeCard` + `LaunchCalendarPanel` +
  `CoachOverviewPanel`; `clients` unchanged; `plans` → `ProgramsPanel`;
  `inbox` → `CoachMessagesPanel`; `calls`/`brain` unchanged; `growth` →
  `GrowthPlaceholder`; `profile` (final `else`) → `CoachSettingsPanel`.
- Notifications bell and the profile-menu popover are now built once as
  `notificationsNode` / `profileMenuNode` and passed into
  `CoachDashboardShell` as the `notifications` / `profileMenu` slots.
- Removed now-dead `navOpen` state and unused icon imports
  (`LayoutDashboard`, `Dumbbell`, `UserRound`, `Users`, `Brain`, `Menu`,
  `Search` — all were only referenced inside the removed sidebar/header
  code; verified no other usages via grep before removing).

## Verification
- `cd apps/web && npx tsc --noEmit` → **exit 0**, no errors.
- `npx eslint` on all touched/created files → 0 new issues. The 2
  pre-existing errors + 2 warnings in `CoachDashboard.tsx` (in
  `ClientProfileScreen`/`CoachLiveControl`, untouched by this task) were
  confirmed present on `HEAD` before my changes via
  `git show HEAD:... | eslint --stdin`.
- `npx vitest run src/components/coaching/dashboard/viewKeys.test.ts` → 2/2
  pass (Task 1 test, unaffected).
- Manual browser smoke test of `/coaching/dashboard` was **not completed** —
  `next dev` in this sandbox hung indefinitely on the first request to that
  route (and subsequently on `/` too), consistent with a sandboxed
  networking/loopback issue (`uv_interface_addresses` errors were also seen
  trying to bind the default dev host) rather than an application bug. I
  relied on `tsc --noEmit`, eslint, and a careful line-by-line reread of the
  final JSX/prop wiring instead.

## Concerns / follow-ups for later tasks
1. **Clients nav badge lost its count.** The old sidebar showed the total
   client count on "Clients". The new `navConfig.buildNavSections` expects
   `clientsAtRisk` (danger-tone "at risk" count), which has no real data
   source yet (`health.ts`/`attention.ts` land in a later task). Per the
   plan's "prefer empty/— states over fake numbers" constraint, I passed
   `clientsAtRisk: 0` (no badge shown) with a `TODO(Task 3)` comment rather
   than reusing `clientCount` under the wrong semantic (that would've mislit
   the danger-red badge for a plain roster count).
2. `DashboardTopBarProps` gained one prop beyond the brief's prose list
   (`onMenuClick?`) to preserve the pre-existing mobile hamburger/drawer UX;
   it's optional and additive, shouldn't block later tasks.
3. Padding/max-width wrapper around panel bodies was preserved as closely as
   possible to the pre-existing behavior (`max-w-none` for `plans`/`brain`,
   `max-w-6xl` otherwise) rather than adopting the `.dc.html` reference's
   1360px max-width — that's a per-panel visual concern better suited to the
   panel-specific tasks (3–8) than this shell task.
4. Could not run a live browser smoke test in this environment (see above).
   Recommend the next task (or a human) do a quick manual pass of
   `/coaching/dashboard?view=programs` (legacy alias) and
   `/coaching/dashboard?view=plans` (new key) in a normal dev environment.

## Review fix: duplicate Add client on mobile

**Problem:** `DashboardTopBar` "Add client" button was always visible. The
Clients view body still has a mobile-only Add client button (`sm:hidden` in
`CoachDashboard.tsx`), so both showed on mobile.

**Fix:** Added `hidden sm:inline-flex` on the top-bar button via
`className={\`${dash.btnAccent} hidden sm:inline-flex\`}` — left
`dash.btnAccent` unchanged globally (only used in this file).

**Verification:**
- `cd apps/web && npx tsc --noEmit` → **exit 0**, no errors.
