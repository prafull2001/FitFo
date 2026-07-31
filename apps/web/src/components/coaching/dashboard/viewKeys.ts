export type DashboardView =
  | "today"
  | "inbox"
  | "clients"
  | "checkins"
  | "plans"
  | "calls"
  | "schedule"
  | "webinars"
  | "brain"
  | "growth"
  | "materials"
  | "payouts"
  | "profile"
  | "landing";

/**
 * Presentation-only workspace group. DashboardView remains the canonical
 * routing model so existing URLs, browser history, and view-specific effects
 * keep working exactly as before.
 */
export type DashboardIntent = "hub" | "coaching" | "business" | "settings";

const VIEW_INTENTS: Record<DashboardView, DashboardIntent> = {
  today: "hub",
  inbox: "coaching",
  clients: "coaching",
  checkins: "coaching",
  plans: "coaching",
  calls: "coaching",
  schedule: "coaching",
  webinars: "business",
  brain: "business",
  growth: "business",
  materials: "business",
  payouts: "settings",
  profile: "settings",
  landing: "settings",
};

export function intentForView(view: DashboardView): DashboardIntent {
  return VIEW_INTENTS[view];
}

const LEGACY: Record<string, DashboardView> = {
  overview: "today",
  today: "today",
  hub: "today",
  messages: "inbox",
  inbox: "inbox",
  clients: "clients",
  checkins: "checkins",
  "check-ins": "checkins",
  programs: "plans",
  plans: "plans",
  calls: "calls",
  schedule: "schedule",
  appointments: "schedule",
  webinars: "webinars",
  "webinar-followups": "webinars",
  followups: "webinars",
  brain: "brain",
  growth: "growth",
  materials: "materials",
  marketing: "materials",
  payouts: "payouts",
  earnings: "payouts",
  billing: "payouts",
  settings: "profile",
  profile: "profile",
  landing: "landing",
  "landing-page": "landing",
  storefront: "landing",
};

/**
 * Canonical view keys are the `DashboardView` union values above.
 * Legacy/aliased query params (overview/hub→today, messages→inbox,
 * programs→plans, settings→profile, marketing→materials) are accepted on
 * read here; `viewToSearchParam` always writes the canonical key.
 */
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

/** Serializable coach-dashboard location for browser history. */
export type DashboardLocation = {
  view: DashboardView;
  clientId?: string | null;
  tab?: ClientProfileTab | null;
  reviewClientId?: string | null;
  /** Profile-only Stripe return state; preserved during initial URL normalization. */
  section?: string | null;
  stripe?: string | null;
};

export function readDashboardLocation(
  search: string = typeof window !== "undefined" ? window.location.search : "",
): DashboardLocation {
  const params = new URLSearchParams(search);
  return {
    view: normalizeViewParam(params.get("view")) ?? "today",
    clientId: params.get("client_id")?.trim() || null,
    tab: normalizeProfileTabParam(params.get("tab")),
    reviewClientId: params.get("review_client_id")?.trim() || null,
    section: params.get("section")?.trim() || null,
    stripe: params.get("stripe")?.trim() || null,
  };
}

export function buildDashboardSearch(loc: DashboardLocation): string {
  const params = new URLSearchParams();
  params.set("view", viewToSearchParam(loc.view));
  const clientId = loc.clientId?.trim();
  if (clientId) {
    params.set("client_id", clientId);
    params.set("tab", loc.tab ?? "overview");
  }
  const reviewClientId = loc.reviewClientId?.trim();
  if (reviewClientId) {
    params.set("review_client_id", reviewClientId);
  }
  const section = loc.section?.trim();
  if (section) {
    params.set("section", section);
  }
  const stripe = loc.stripe?.trim();
  if (stripe) {
    params.set("stripe", stripe);
  }
  return params.toString();
}

/**
 * Write dashboard query params. Use `push` for in-app navigation so Chrome Back
 * stays inside the dashboard; `replace` for silent sync / initial hydrate.
 */
export function writeDashboardLocation(
  loc: DashboardLocation,
  mode: "push" | "replace" = "push",
): void {
  if (typeof window === "undefined") return;
  const qs = buildDashboardSearch(loc);
  const next = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next === current) return;
  if (mode === "push") {
    window.history.pushState({ fitfoDashboard: true }, "", next);
  } else {
    window.history.replaceState({ fitfoDashboard: true }, "", next);
  }
}
