# Web Coach Dashboard Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild `/coaching/dashboard` to match `docs/design/fitfo-coaching-dashboard/project/FitFo Coach Dashboard.dc.html` with a modular shell + per-view components, wired to real coaching APIs.

**Architecture:** Extract layout into `apps/web/src/components/coaching/dashboard/*`. `CoachDashboard.tsx` stays the orchestrator (auth, overview fetch, deep links). Views become panels; client profile and drawer become dedicated modules. Dual URL view keys during transition.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind 4, Lucide, existing `coachingApi.ts`, Satoshi via `--font-sans` / `--font-display`.

## Global Constraints

- Surface: web only — `/coaching/dashboard` in `apps/web` (no mobile CoachShell changes).
- Visual source of truth: `docs/design/fitfo-coaching-dashboard/project/FitFo Coach Dashboard.dc.html` (read CSS/HTML; do not invent from screenshots).
- Accent `#ff5a14`; page bg `#000`; sidebar `#0a0a0b`; text `#f5f5f4`; borders `rgba(255,255,255,0.08)`.
- Real data only — never hardcode prototype client names (Anastasia Dell, etc.).
- Prefer empty/`—` states over fake numbers when API fields are missing.
- Preserve deep links: `?view=`, `?client_id=`, `?tab=`, plan-review query params.
- Accept legacy view keys (`overview`→`today`, `messages`→`inbox`, `programs`→`plans`, `settings`→`profile`) and new keys.
- No new backend endpoints unless a phase is blocked; call out before adding.
- Verify each task with `cd apps/web && npx tsc --noEmit` (primary gate). Manual walk of `/coaching/dashboard` for visual tasks.

---

## File structure (locked)

```
apps/web/src/components/coaching/dashboard/
  dashboardTheme.ts
  viewKeys.ts
  navConfig.ts
  health.ts
  attention.ts
  CoachDashboardShell.tsx
  DashboardSidebar.tsx
  DashboardTopBar.tsx
  TodayPanel.tsx
  ClientsPanel.tsx
  PlansPanel.tsx
  InboxPanel.tsx
  CallsPanel.tsx
  GrowthPanel.tsx
  BrainPanel.tsx
  ProfilePanel.tsx
  ClientProfilePage.tsx
  ClientDrawer.tsx
  HealthBadge.tsx
  AttentionRow.tsx
```

Modify: `apps/web/src/components/coaching/CoachDashboard.tsx` (orchestrator wiring; eventually thin).

Design reference (read-only): `docs/design/fitfo-coaching-dashboard/project/FitFo Coach Dashboard.dc.html`.

---

### Task 1: View keys, theme tokens, nav config

**Files:**
- Create: `apps/web/src/components/coaching/dashboard/viewKeys.ts`
- Create: `apps/web/src/components/coaching/dashboard/dashboardTheme.ts`
- Create: `apps/web/src/components/coaching/dashboard/navConfig.ts`
- Create: `apps/web/src/components/coaching/dashboard/viewKeys.test.ts`

**Interfaces:**
- Produces: `DashboardView`, `normalizeViewParam`, `viewToSearchParam`, `DASHBOARD`, `buildNavSections`

- [ ] **Step 1: Write the failing test for view key aliases**

Create `apps/web/src/components/coaching/dashboard/viewKeys.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { normalizeViewParam, viewToSearchParam, type DashboardView } from "./viewKeys";

describe("viewKeys", () => {
  it("maps legacy and new query params to DashboardView", () => {
    expect(normalizeViewParam("overview")).toBe("today");
    expect(normalizeViewParam("today")).toBe("today");
    expect(normalizeViewParam("messages")).toBe("inbox");
    expect(normalizeViewParam("inbox")).toBe("inbox");
    expect(normalizeViewParam("programs")).toBe("plans");
    expect(normalizeViewParam("plans")).toBe("plans");
    expect(normalizeViewParam("settings")).toBe("profile");
    expect(normalizeViewParam("profile")).toBe("profile");
    expect(normalizeViewParam("clients")).toBe("clients");
    expect(normalizeViewParam("bogus")).toBeNull();
    expect(normalizeViewParam(null)).toBeNull();
  });

  it("serializes canonical keys for the URL", () => {
    const views: DashboardView[] = [
      "today",
      "inbox",
      "clients",
      "plans",
      "calls",
      "brain",
      "growth",
      "profile",
    ];
    for (const v of views) {
      expect(viewToSearchParam(v)).toBe(v);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from repo root (vitest is used by existing `apps/web/src/lib/*.test.ts` files; if no runner is wired, install temporarily or run via):

```bash
cd apps/web && npx --yes vitest run src/components/coaching/dashboard/viewKeys.test.ts
```

Expected: FAIL — cannot resolve `./viewKeys`.

- [ ] **Step 3: Implement `viewKeys.ts`**

```ts
export type DashboardView =
  | "today"
  | "inbox"
  | "clients"
  | "plans"
  | "calls"
  | "brain"
  | "growth"
  | "profile";

const LEGACY: Record<string, DashboardView> = {
  overview: "today",
  today: "today",
  messages: "inbox",
  inbox: "inbox",
  clients: "clients",
  programs: "plans",
  plans: "plans",
  calls: "calls",
  brain: "brain",
  growth: "growth",
  settings: "profile",
  profile: "profile",
};

export function normalizeViewParam(raw: string | null | undefined): DashboardView | null {
  if (!raw) return null;
  return LEGACY[raw.trim().toLowerCase()] ?? null;
}

export function viewToSearchParam(view: DashboardView): string {
  return view;
}

/** Map old ProfileTab deep-link values onto the redesigned profile tabs. */
export type ClientProfileTab =
  | "overview"
  | "checkins"
  | "progress"
  | "plan"
  | "workouts"
  | "nutrition"
  | "messages"
  | "notes"
  | "activity";

const TAB_ALIASES: Record<string, ClientProfileTab> = {
  overview: "overview",
  intake: "overview",
  about: "overview",
  checkins: "checkins",
  progress: "progress",
  plan: "plan",
  program: "plan",
  workouts: "workouts",
  logs: "workouts",
  nutrition: "nutrition",
  diet: "nutrition",
  messages: "messages",
  notes: "notes",
  activity: "activity",
};

export function normalizeProfileTabParam(
  raw: string | null | undefined,
): ClientProfileTab {
  if (!raw) return "overview";
  return TAB_ALIASES[raw.trim().toLowerCase()] ?? "overview";
}
```

- [ ] **Step 4: Implement `dashboardTheme.ts`**

```ts
/** Design tokens from FitFo Coach Dashboard.dc.html */
export const DASHBOARD = {
  accent: "#ff5a14",
  accentSoft: "#ff8a4c",
  accentMutedBg: "rgba(255,90,20,0.12)",
  accentTagBg: "rgba(255,90,20,0.14)",
  pageBg: "#000000",
  sidebarBg: "#0a0a0b",
  card: "#151517",
  cardAlt: "#101012",
  cardDeep: "#0d0d0e",
  elevated: "#1f1f22",
  border: "rgba(255,255,255,0.08)",
  borderSubtle: "rgba(255,255,255,0.05)",
  borderStrong: "rgba(255,255,255,0.1)",
  text: "#f5f5f4",
  textSecondary: "#a1a1aa",
  textMuted: "#71717a",
  textFaint: "#52525b",
  green: "#34d399",
  greenBg: "rgba(34,197,94,0.14)",
  yellow: "#fbbf24",
  yellowBg: "rgba(234,179,8,0.14)",
  red: "#f87171",
  redBg: "rgba(239,68,68,0.16)",
  gray: "#a1a1aa",
  grayBg: "rgba(255,255,255,0.07)",
  sidebarWidth: 224,
  topBarHeight: 60,
  drawerWidth: 460,
} as const;

export const dash = {
  page: "bg-black text-[#f5f5f4] font-[family-name:var(--font-sans)]",
  sidebar:
    "flex h-full w-[224px] shrink-0 flex-col border-r border-white/[0.08] bg-[#0a0a0b]",
  topBar:
    "flex h-[60px] shrink-0 items-center gap-3 border-b border-white/[0.08] bg-black/70 px-7 backdrop-blur-sm",
  card: "rounded-xl border border-white/[0.08] bg-[#151517]",
  cardAlt: "rounded-xl border border-white/[0.08] bg-[#101012]",
  input:
    "h-[34px] rounded-[9px] border border-white/[0.08] bg-[#151517] px-3 text-[13px] text-[#f5f5f4] outline-none placeholder:text-[#71717a]",
  btnAccent:
    "inline-flex h-[34px] items-center justify-center rounded-[9px] bg-[#ff5a14] px-3.5 text-[13px] font-bold text-black hover:bg-[#ff6a2c]",
  btnGhost:
    "inline-flex items-center justify-center rounded-[9px] border border-white/10 bg-[#1f1f22] px-3.5 py-2 text-[13px] font-bold text-[#f5f5f4]",
  sectionLabel:
    "px-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#52525b]",
  navActive: "bg-[#1f1f22] font-bold text-[#f5f5f4]",
  navIdle: "font-medium text-[#8a8a93] hover:bg-white/[0.03]",
} as const;
```

- [ ] **Step 5: Implement `navConfig.ts`**

```ts
import type { LucideIcon } from "lucide-react";
import {
  Brain,
  Inbox,
  LineChart,
  Sun,
  Users,
  Video,
  UserRound,
  Sparkles,
} from "lucide-react";
import type { DashboardView } from "./viewKeys";

export type NavItem = {
  key: DashboardView;
  label: string;
  icon: LucideIcon;
  count?: number;
  badgeTone?: "accent" | "danger";
};

export type NavSection = {
  id: string;
  label?: string;
  items: NavItem[];
};

export function buildNavSections(opts: {
  unreadMessages: number;
  clientsAtRisk: number;
  plansNeedingReview: number;
  brainEnabled: boolean;
}): NavSection[] {
  const coaching: NavItem[] = [
    {
      key: "inbox",
      label: "Inbox",
      icon: Inbox,
      count: opts.unreadMessages,
      badgeTone: "accent",
    },
    {
      key: "clients",
      label: "Clients",
      icon: Users,
      count: opts.clientsAtRisk,
      badgeTone: "danger",
    },
    {
      key: "plans",
      label: "Plans",
      icon: Sparkles,
      count: opts.plansNeedingReview,
      badgeTone: "accent",
    },
    { key: "calls", label: "Calls", icon: Video },
  ];

  const tools: NavItem[] = [
    ...(opts.brainEnabled
      ? ([{ key: "brain" as const, label: "Brain", icon: Brain }] satisfies NavItem[])
      : []),
    { key: "growth", label: "Growth", icon: LineChart },
  ];

  return [
    { id: "home", items: [{ key: "today", label: "Today", icon: Sun }] },
    { id: "coaching", label: "Coaching", items: coaching },
    { id: "tools", label: "Tools", items: tools },
    {
      id: "account",
      label: "Account",
      items: [{ key: "profile", label: "Profile", icon: UserRound }],
    },
  ].filter((s) => s.items.length > 0);
}

export const VIEW_TITLES: Record<DashboardView, string> = {
  today: "",
  inbox: "Inbox",
  clients: "Clients",
  plans: "Plans",
  calls: "Calls",
  brain: "Brain",
  growth: "Growth",
  profile: "Profile",
};
```

- [ ] **Step 6: Re-run test**

```bash
cd apps/web && npx --yes vitest run src/components/coaching/dashboard/viewKeys.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/components/coaching/dashboard/viewKeys.ts \
  apps/web/src/components/coaching/dashboard/viewKeys.test.ts \
  apps/web/src/components/coaching/dashboard/dashboardTheme.ts \
  apps/web/src/components/coaching/dashboard/navConfig.ts
git commit -m "$(cat <<'EOF'
Add coach dashboard view keys, theme tokens, and nav config.

EOF
)"
```

---

### Task 2: Shell + wire orchestrator (Phase 1 chrome)

**Files:**
- Create: `apps/web/src/components/coaching/dashboard/DashboardSidebar.tsx`
- Create: `apps/web/src/components/coaching/dashboard/DashboardTopBar.tsx`
- Create: `apps/web/src/components/coaching/dashboard/CoachDashboardShell.tsx`
- Modify: `apps/web/src/components/coaching/CoachDashboard.tsx`

**Interfaces:**
- Consumes: `buildNavSections`, `VIEW_TITLES`, `DashboardView`, `normalizeViewParam`, `dash`
- Produces: `CoachDashboardShell` props for view switching + children

- [ ] **Step 1: Implement `DashboardSidebar.tsx`**

Match design: 224px, coach name + `/vector-no-bg.png`, section labels, active `#1f1f22`, accent icon when active, badge pills (accent = black text on `#ff5a14`; danger = red tint).

Props:

```ts
export type DashboardSidebarProps = {
  coachName: string;
  view: DashboardView;
  sections: NavSection[];
  onNavigate: (view: DashboardView) => void;
  showClose?: boolean;
  onClose?: () => void;
};
```

Use Lucide icons from `navConfig`. Active icon color `var(--accent)` or `text-[#ff5a14]`. Idle `#71717a`.

- [ ] **Step 2: Implement `DashboardTopBar.tsx`**

Props: `title`, `showClientSearch`, `search`, `onSearchChange`, `onAddClient`, `notifications` slot (reuse existing `NotificationsBell` via `reactNode`), `coachName`, `coachPhotoUrl`, `onOpenProfileMenu`.

Height 60px; clients search + Add client only when `showClientSearch`.

- [ ] **Step 3: Implement `CoachDashboardShell.tsx`**

```tsx
export type CoachDashboardShellProps = {
  coachName: string;
  coachPhotoUrl?: string | null;
  view: DashboardView;
  sections: ReturnType<typeof buildNavSections>;
  onNavigate: (view: DashboardView) => void;
  search: string;
  onSearchChange: (v: string) => void;
  onAddClient: () => void;
  notifications: React.ReactNode;
  profileMenu: React.ReactNode;
  onOpenProfileMenu: () => void;
  children: React.ReactNode;
  drawer?: React.ReactNode;
};
```

Layout: `flex h-[100dvh] overflow-hidden bg-black` → sidebar (desktop) + mobile drawer + main column (top bar + scroll body). Set CSS variable `--accent: #ff5a14` on the root shell div.

- [ ] **Step 4: Wire into `CoachDashboard.tsx`**

1. Change `type View` usage to `DashboardView` (import from `viewKeys`).
2. Default state: `useState<DashboardView>("today")`.
3. On mount / URL: `normalizeViewParam(searchParams.get("view"))` → set view.
4. When setting URL, write `viewToSearchParam(view)`.
5. Replace inline sidebar + header with `<CoachDashboardShell …>`.
6. Map body:
   - `today` → existing overview block (`PersonalWelcomeCard` + `LaunchCalendarPanel` + `CoachOverviewPanel`) temporarily
   - `clients` → existing clients body
   - `plans` → existing `ProgramsPanel` (was `programs`)
   - `inbox` → existing `CoachMessagesPanel` (was `messages`)
   - `calls` → existing calls UI
   - `brain` → `CreatorBrainPanel`
   - `growth` → temporary: link/embed message “Growth coming in Phase 5” OR inline a thin wrapper that renders existing `ReferralDashboard` if importable without breaking
   - `profile` → existing settings UI (was `settings`)
7. Update every `setView("overview"|"programs"|"messages"|"settings")` call site to new keys.
8. Keep `selected` client profile behavior working (still in-file `ClientProfileScreen` until Task 4).

- [ ] **Step 5: Typecheck**

```bash
cd apps/web && npx tsc --noEmit
```

Expected: exit 0.

- [ ] **Step 6: Manual smoke**

Open `/coaching/dashboard`. Confirm sidebar labels Today / Inbox / Clients / Plans / Calls / Brain? / Growth / Profile. Navigate each view; old `?view=programs` still opens Plans.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/components/coaching/dashboard/ \
  apps/web/src/components/coaching/CoachDashboard.tsx
git commit -m "$(cat <<'EOF'
Wire coach dashboard shell with new nav IA.

EOF
)"
```

---

### Task 3: Health helpers + attention queue (data for Today/Clients)

**Files:**
- Create: `apps/web/src/components/coaching/dashboard/health.ts`
- Create: `apps/web/src/components/coaching/dashboard/attention.ts`
- Create: `apps/web/src/components/coaching/dashboard/health.test.ts`
- Create: `apps/web/src/components/coaching/dashboard/HealthBadge.tsx`
- Create: `apps/web/src/components/coaching/dashboard/AttentionRow.tsx`

**Interfaces:**
- Consumes: `CohortClient`, `CohortOverview` from `apps/web/src/lib/coachingApi.ts`
- Produces: `clientHealth`, `buildAttentionItems`, `HealthBadge`, `AttentionRow`

- [ ] **Step 1: Write failing tests for `clientHealth`**

```ts
import { describe, expect, it } from "vitest";
import { clientHealth } from "./health";
import type { CohortClient } from "@/lib/coachingApi";

function stub(partial: Partial<CohortClient>): CohortClient {
  return {
    id: "1",
    name: "Test",
    preferred_name: null,
    email: null,
    status: "active",
    tier: null,
    created_at: null,
    last_activity_at: null,
    hit_yesterday: false,
    workouts_this_week: 0,
    adherence: null,
    weight_today: null,
    weekly_check_ins: [],
    review_flags: [],
    ...partial,
  };
}

describe("clientHealth", () => {
  it("marks paused status", () => {
    expect(clientHealth(stub({ status: "paused" })).key).toBe("paused");
  });

  it("marks at_risk when inactive / low adherence", () => {
    expect(
      clientHealth(
        stub({
          workouts_this_week: 0,
          last_activity_at: new Date(Date.now() - 6 * 864e5).toISOString(),
        }),
      ).key,
    ).toBe("at_risk");
  });
});
```

Reuse pulse logic ideas from `CoachOverviewPanel.tsx` (`ClientPulse`) — extract, don’t duplicate conflicting rules.

- [ ] **Step 2: Implement `health.ts` + `HealthBadge.tsx`**

`clientHealth(client)` returns `{ key, label, color, bg }` using `DASHBOARD` colors.

`HealthBadge` renders the pill with dot from the design.

- [ ] **Step 3: Implement `attention.ts` + `AttentionRow.tsx`**

`buildAttentionItems(overview: CohortOverview, opts: { pendingPlanReviews: number })` returns ranked list of `{ id, tag, tagTone, name, reason, context, time, actionLabel, actionKind, clientId? }` from:

- clients with unread messages
- clients with overdue / missing check-ins (from `weekly_check_ins` / review flags if present)
- pending program count (single aggregate row when `pending_programs > 0`)
- billing failed / launch `needs_help` when present on client or leads
- inactive clients (no activity ≥ N days)

Do **not** invent fixed “7 things”. Count = `items.length`. Empty → callers show “You’re clear”.

`AttentionRow` matches the design row (dot, tag, name+reason, context, time, action button).

- [ ] **Step 4: Run tests + tsc**

```bash
cd apps/web && npx --yes vitest run src/components/coaching/dashboard/health.test.ts && npx tsc --noEmit
```

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/coaching/dashboard/
git commit -m "$(cat <<'EOF'
Add client health and attention queue helpers for Today.

EOF
)"
```

---

### Task 4: Today panel + Clients table + Client drawer (Phase 2)

**Files:**
- Create: `apps/web/src/components/coaching/dashboard/TodayPanel.tsx`
- Create: `apps/web/src/components/coaching/dashboard/ClientsPanel.tsx`
- Create: `apps/web/src/components/coaching/dashboard/ClientDrawer.tsx`
- Modify: `CoachDashboard.tsx` to render these for `today` / `clients`

**Interfaces:**
- Consumes: `buildAttentionItems`, `clientHealth`, `HealthBadge`, `AttentionRow`, `DASHBOARD`
- Produces: panels + drawer open/close callbacks

- [ ] **Step 1: `TodayPanel.tsx`**

Layout from HTML `isToday` block:

1. Greeting: `Good {morning|afternoon|evening}, {firstName}` + “You have **N things** that need your attention.” (N from attention items; if 0, “You’re clear for now.”)
2. Needs your attention list (`AttentionRow`), optional Snooze all = no-op or local dismiss for session only (do not persist unless API exists).
3. Clients at risk column (filter `clientHealth === at_risk`).
4. Upcoming call card — if live/calls API has a next session, show it; else empty card “No upcoming call”.
5. Business snapshot row — map from `overview.stats` only (active clients, adherence if present, at-risk count, collected MRR if launch stats, new this week if available). Omit cells with no data rather than faking `$6,300`.

Callbacks: `onOpenClient(clientId)`, `onOpenDrawer(client)`, `onAttentionAction(item)`, `onGoPlans`, `onGoInbox`, `onGoCalls`.

- [ ] **Step 2: `ClientsPanel.tsx`**

Urgency table matching design columns: Client, Goal, Health, Plan·week, Wkts, Last, Check-in, Msg, Next action.

- Filter tabs: Needs attention / At risk / Onboarding / On track / Paused / All — derive from `clientHealth` + status; counts are real.
- Goal column: use available intake/goal fields if on client; else `—`.
- Row click → `onOpenProfile(client)`. Optional secondary affordance or long-press not required; add a small “peek” control or open drawer from action column when useful.
- Search uses existing `search` from top bar (filter client label).
- Keep pagination / load-more if orchestrator already has it.

- [ ] **Step 3: `ClientDrawer.tsx`**

Fixed overlay, 460px right panel, backdrop. Sections from design: header, current program, adherence + weight mini charts (simple CSS bars from real weekly workouts / weight if present), nutrition/check-in/injuries/billing rows (`—` when missing), coach notes if API has them, recent activity timeline from available events.

Props: `open`, `client`, `onClose`, `onOpenProfile`, `onPrimaryAction`.

- [ ] **Step 4: Wire in orchestrator**

Replace temporary today/clients bodies. State: `drawerClient: CohortClient | null`.

- [ ] **Step 5: Typecheck + manual QA against HTML Today/Clients/Drawer sections**

```bash
cd apps/web && npx tsc --noEmit
```

- [ ] **Step 6: Commit**

```bash
git commit -m "$(cat <<'EOF'
Add Today, Clients table, and client drawer matching redesign.

EOF
)"
```

---

### Task 5: Client profile page (Phase 3)

**Files:**
- Create: `apps/web/src/components/coaching/dashboard/ClientProfilePage.tsx`
- Modify: `CoachDashboard.tsx` — use `ClientProfilePage` instead of in-file `ClientProfileScreen` for the selected client path
- Optionally move helpers (`checkinPhotoEntries`, etc.) out of monolith into shared util if needed by the new page

**Interfaces:**
- Consumes: `ClientProfileTab`, `normalizeProfileTabParam`, existing deep dive / diet / logs panels
- Produces: redesigned profile chrome with 9 tabs

- [ ] **Step 1: Scaffold `ClientProfilePage` chrome**

Breadcrumb Clients / Name; avatar initials; health badge; goal · week · coaching since · last active; email · billing; actions Message / Edit plan / Add note / Schedule check-in / more.

Status summary grid (5 cells) from deep-dive / adherence / weight / nutrition / check-in / next action — real fields only.

Sticky tab nav with the 9 design tabs.

- [ ] **Step 2: Wire tab bodies**

| Tab | Implementation |
|-----|----------------|
| Overview | Attention for this client + goal card + latest check-in + recent workouts summary (from deep dive) |
| Check-ins | Existing check-in UI from current `ClientProfileScreen` |
| Progress | Photos/weight from check-ins; measurements/PRs empty if missing |
| Plan | Program summary + `onBuildProgram` / editor entry |
| Workouts | Existing logs tab content |
| Nutrition | `ClientDietPanel` |
| Messages | `onOpenMessage(clientId)` or embed messages panel filtered to client |
| Notes | Existing notes / about freeform if any; else empty composer stub that no-ops with clear copy if no API |
| Activity | Timeline composed from workouts + check-ins + billing events available on deep dive |

Map deep-link tabs via `normalizeProfileTabParam`.

- [ ] **Step 3: Remove or deprecate in-file `ClientProfileScreen` once parity is reached** (keep `LeadProfileScreen` in monolith or extract later).

- [ ] **Step 4: Typecheck + manual: open `?client_id=&tab=checkins` and each tab**

- [ ] **Step 5: Commit**

```bash
git commit -m "$(cat <<'EOF'
Redesign client profile page with new tab set.

EOF
)"
```

---

### Task 6: Plans / Inbox / Calls restyle (Phase 4)

**Files:**
- Create: `PlansPanel.tsx`, `InboxPanel.tsx`, `CallsPanel.tsx`
- Modify: wrappers only — keep `ProgramsPanel`, `CoachMessagesPanel`, and calls logic

- [ ] **Step 1: `PlansPanel`** — outer chrome matching design (tabs Needs review / Waiting / …). Primary review card layout for pending plan reviews from existing `listPlanReviews` / `ProgramsPanel` data. Prefer wrapping `ProgramsPanel` with new header/tabs rather than rewriting the editor.

- [ ] **Step 2: `InboxPanel`** — restyle list + thread chrome around `CoachMessagesPanel` (or pass className hooks). Status chips (PROGRAM REQUESTED, etc.) only when derivable from real message/plan state; otherwise omit chip.

- [ ] **Step 3: `CallsPanel`** — restyle go-live / schedule / recordings list to match design cards; keep Agora/live wiring intact.

- [ ] **Step 4: Typecheck + smoke messaging send + plan review open**

- [ ] **Step 5: Commit**

```bash
git commit -m "$(cat <<'EOF'
Restyle Plans, Inbox, and Calls to match dashboard redesign.

EOF
)"
```

---

### Task 7: Growth + Brain + Profile (Phase 5)

**Files:**
- Create: `GrowthPanel.tsx`, `BrainPanel.tsx`, `ProfilePanel.tsx`
- Modify: `CoachDashboard.tsx`

- [ ] **Step 1: `GrowthPanel`** — fold referral/leads UI from `ReferralDashboard.tsx` and/or overview leads into the design’s Growth layout (metrics + leads table). Navigate away from requiring `/coaching/referrals` for core growth ops (that route can remain as alias).

- [ ] **Step 2: `BrainPanel`** — thin wrapper: `<CreatorBrainPanel />` inside design padding; hide nav when flag off.

- [ ] **Step 3: `ProfilePanel`** — settings rows matching design (coaching page URL, pricing, community, security) using real coach fields from overview; keep sign-out via existing menu.

- [ ] **Step 4: Typecheck + manual Growth/Brain/Profile**

- [ ] **Step 5: Commit**

```bash
git commit -m "$(cat <<'EOF'
Add Growth, Brain, and Profile panels for redesigned dashboard.

EOF
)"
```

---

### Task 8: Monolith cleanup (Phase 6)

**Files:**
- Modify: `CoachDashboard.tsx` — strip dead sidebar/header/CSS; leave auth + data loading + shell composition
- Delete unused in-file UI if fully replaced
- Confirm URL aliases still work; document canonical keys in a short comment near `normalizeViewParam`

- [ ] **Step 1: Remove obsolete layout JSX and unused imports from `CoachDashboard.tsx`

- [ ] **Step 2: Ensure file is orchestrator-sized (target: data hooks + `<CoachDashboardShell>` + modals like `AddClientModal`)

- [ ] **Step 3: Full typecheck + lint on touched paths**

```bash
cd apps/web && npx tsc --noEmit && npx eslint src/components/coaching/dashboard src/components/coaching/CoachDashboard.tsx
```

- [ ] **Step 4: Manual regression checklist**

- [ ] Sign in
- [ ] Today attention + at-risk
- [ ] Clients filters + open profile + drawer
- [ ] Inbox send/receive
- [ ] Plans review
- [ ] Calls go-live entry
- [ ] Growth loads
- [ ] Brain if enabled
- [ ] Profile / sign out
- [ ] Deep links: `?view=programs`, `?view=plans`, `?client_id=`, `?tab=diet`→nutrition

- [ ] **Step 5: Commit**

```bash
git commit -m "$(cat <<'EOF'
Slim CoachDashboard orchestrator after redesign extraction.

EOF
)"
```

---

## Spec coverage checklist

| Spec requirement | Task |
|------------------|------|
| Shell + sidebar IA + tokens | 1–2 |
| Today + Clients + drawer | 3–4 |
| Client profile 9 tabs | 5 |
| Plans / Inbox / Calls restyle | 6 |
| Growth + Brain + Profile | 7 |
| Monolith cleanup + deep links | 2, 5, 8 |
| Real data only / empty states | 3–4 (helpers + panels) |
| Dual view keys | 1–2 |

## Notes for implementers

- Prefer Tailwind utility classes matching token values over new CSS files.
- Satoshi is already loaded in `apps/web/src/app/layout.tsx` as `--font-sans`.
- Do not expand scope into mobile or admin.
- When stuck on missing API fields, ship the layout with `—` and a one-line code comment `// no API yet` — do not block the phase.
