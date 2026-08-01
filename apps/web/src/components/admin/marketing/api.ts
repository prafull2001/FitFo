/**
 * Typed client for /api/admin/marketing/* (which proxies to FastAPI).
 *
 * One place that knows how to talk to the backend, so an error message from
 * the service layer reaches the operator verbatim instead of becoming
 * "Request failed". Those messages are written to be read — "This campaign is
 * not ready to activate: Step 4 has no subject line" is the whole point.
 */

import type {
  Analytics,
  Block,
  BlocksMeta,
  Campaign,
  CampaignSummary,
  Contact,
  ContactFilters,
  CostEstimate,
  CountryRate,
  Enrollment,
  InboundMessage,
  InboxSummary,
  LeadDripEnrollResult,
  LeadDripStatus,
  LeadDripTestSendResult,
  LeadDripTickResult,
  LeadList,
  MarketingSettings,
  MarketingSystemsOverview,
  MarketingTemplate,
  MessageStats,
  Overview,
  PreviewResult,
  Readiness,
  ReportsOverview,
  SavedSegment,
  Step,
  TestRecipient,
} from "./types";

const BASE = "/api/admin/marketing";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    method: init?.method ?? "GET",
    cache: "no-store",
    headers: init?.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    const detail =
      (payload && typeof payload === "object" && "detail" in payload
        ? String((payload as { detail: unknown }).detail)
        : typeof payload === "string" && payload
          ? payload
          : null) ?? `Request failed (${response.status})`;
    // A bare 404 here means the API server does not have the marketing routes
    // at all — it is running a build from before the engine shipped. The raw
    // "Not Found" tells an operator nothing and sends them hunting for a bug
    // in the dashboard, so name the actual cause.
    if (response.status === 404) {
      throw new ApiError(
        "The API server does not have the campaigns engine yet — it is running an " +
          "older build. Redeploy apps/api (the droplet), then reload this page. " +
          "Broadcast, SMS health and Suppression keep working in the meantime.",
        404,
      );
    }
    throw new ApiError(detail, response.status);
  }
  return payload as T;
}

const get = <T,>(path: string) => request<T>(path);
const post = <T,>(path: string, body?: unknown) => request<T>(path, { method: "POST", body: body ?? {} });
const patch = <T,>(path: string, body: unknown) => request<T>(path, { method: "PATCH", body });
const del = <T,>(path: string) => request<T>(path, { method: "DELETE" });

const qs = (
  params: Record<string, string | number | boolean | string[] | undefined | null>,
) => {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      // Repeated keys (`tags=a&tags=b`), for a FastAPI `Query(default=None): List[str]`
      // param — `URLSearchParams.set` would keep only the last one.
      value
        .filter((entry) => entry !== undefined && entry !== null && entry !== "")
        .forEach((entry) => search.append(key, String(entry)));
      return;
    }
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  });
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
};

export const marketingApi = {
  // ---- overview / settings ------------------------------------------------
  overview: () => get<Overview>("/overview"),
  // Every automated sender FitFo has, and whether it is actually running —
  // see apps/api/app/services/marketing_systems.py for the full contract.
  systems: () => get<MarketingSystemsOverview>("/systems"),
  settings: () => get<{ settings: MarketingSettings; defaults: MarketingSettings }>("/settings"),
  updateSettings: (body: Partial<MarketingSettings>) =>
    patch<{ settings: MarketingSettings }>("/settings", body),
  blocksMeta: () => get<BlocksMeta>("/blocks/meta"),
  options: () =>
    get<{
      coaches: { id: string; name: string; handle?: string | null }[];
      communities: { id: string; name: string; coach_id?: string | null }[];
      lead_sources: { key: string; label: string; coach_scoped: boolean }[];
    }>("/options"),
  audit: (params: { entity_type?: string; entity_id?: string; limit?: number } = {}) =>
    get<{ rows: { id: string; actor?: string | null; action: string; summary?: string | null; created_at: string }[] }>(
      `/audit${qs(params)}`,
    ),

  // ---- campaigns ----------------------------------------------------------
  campaigns: (includeArchived = false) =>
    get<{ campaigns: Campaign[] }>(`/campaigns${qs({ include_archived: includeArchived })}`),
  campaign: (id: string) => get<CampaignSummary>(`/campaigns/${id}`),
  createCampaign: (body: Record<string, unknown>) =>
    post<{ campaign: Campaign }>("/campaigns", body),
  updateCampaign: (id: string, body: Record<string, unknown>) =>
    patch<{ campaign: Campaign }>(`/campaigns/${id}`, body),
  deleteCampaign: (id: string) => del<{ deleted?: boolean }>(`/campaigns/${id}`),
  setCampaignStatus: (id: string, status: string) =>
    post<{ campaign: Campaign }>(`/campaigns/${id}/status`, { status }),
  duplicateCampaign: (id: string, body: { name?: string; key?: string }) =>
    post<{ campaign: Campaign }>(`/campaigns/${id}/duplicate`, body),
  readiness: (id: string) => get<Readiness>(`/campaigns/${id}/readiness`),
  syncCampaign: (id: string) => post<Record<string, unknown>>(`/campaigns/${id}/sync`),
  tickCampaign: (id: string, body: { limit?: number; dry_run: boolean }) =>
    post<Record<string, unknown>>(`/campaigns/${id}/tick`, body),
  enroll: (id: string, body: { contact_ids?: string[]; list_id?: string }) =>
    post<{ enrolled: number; skipped: number }>(`/campaigns/${id}/enroll`, body),
  enrollments: (
    id: string,
    params: { status?: string; limit?: number; offset?: number } = {},
  ) => get<{ total: number; rows: Enrollment[] }>(`/campaigns/${id}/enrollments${qs(params)}`),

  // ---- steps --------------------------------------------------------------
  steps: (campaignId: string) => get<{ steps: Step[] }>(`/campaigns/${campaignId}/steps`),
  createStep: (campaignId: string, body: Record<string, unknown>) =>
    post<{ step: Step }>(`/campaigns/${campaignId}/steps`, body),
  updateStep: (stepId: string, body: Record<string, unknown>) =>
    patch<{ step: Step }>(`/steps/${stepId}`, body),
  deleteStep: (stepId: string) => del<{ deleted?: boolean }>(`/steps/${stepId}`),
  reorderSteps: (campaignId: string, stepIds: string[]) =>
    post<{ steps: Step[] }>(`/campaigns/${campaignId}/steps/reorder`, { step_ids: stepIds }),
  preview: (body: {
    campaign_id: string;
    step_id?: string;
    step?: Record<string, unknown>;
    contact_id?: string;
  }) => post<PreviewResult>("/preview", body),
  testSend: (body: { campaign_id: string; step_id: string; email?: string; phone?: string }) =>
    post<{ sent: boolean; recipient: string; preview: string }>("/test-send", body),

  // ---- analytics ----------------------------------------------------------
  analytics: (campaignId: string) => get<Analytics>(`/campaigns/${campaignId}/analytics`),
  exportUrl: (campaignId: string) => `${BASE}/campaigns/${campaignId}/export.csv`,

  // ---- reports (§6-G2 — cross-campaign, cross-creator rollup) -------------
  // One request feeds both the Home per-creator rollup and the Reports
  // screen's creator-comparison table — never one analytics() call per
  // campaign, which would be an N+1 on every page load.
  reports: (params: { days?: number; coach_id?: string | null } = {}) =>
    get<ReportsOverview>(`/reports${qs({ days: params.days, coach_id: params.coach_id })}`),

  // ---- lists / contacts ---------------------------------------------------
  lists: (campaignId?: string) =>
    get<{ lists: LeadList[]; sources: { key: string; label: string }[] }>(
      `/lists${qs({ campaign_id: campaignId })}`,
    ),
  createList: (body: Record<string, unknown>) => post<{ list: LeadList }>("/lists", body),
  updateList: (id: string, body: Record<string, unknown>) =>
    patch<{ list: LeadList }>(`/lists/${id}`, body),
  addMembers: (listId: string, contactIds: string[]) =>
    post<{ added: number; reactivated: number }>(`/lists/${listId}/members`, {
      contact_ids: contactIds,
    }),
  removeMembers: (listId: string, contactIds: string[], reason?: string) =>
    post<{ removed: number }>(`/lists/${listId}/members/remove`, {
      contact_ids: contactIds,
      reason,
    }),
  removedMembers: (listId: string) =>
    get<{ rows: { contact_id: string; removed_at: string; removed_reason?: string | null; contact?: Contact }[] }>(
      `/lists/${listId}/removed`,
    ),
  importContacts: (listId: string, body: { text?: string; rows?: Record<string, unknown>[]; source?: string }) =>
    post<{ imported: number; skipped: number; errors: { row: string; reason: string }[] }>(
      `/lists/${listId}/import`,
      body,
    ),
  syncList: (listId: string) => post<Record<string, unknown>>(`/lists/${listId}/sync`),
  contacts: (
    params: {
      list_id?: string;
      campaign_id?: string;
      search?: string;
      email_status?: string;
      sms_status?: string;
      // Filters the Audience workspace's Filter rail added on top of the
      // original four (§2.6 / §6-G3's since-shipped half): tags is
      // match-any, attribute_key/value is a single exact merge-tag match —
      // `list_contacts` only supports one attribute pair per call, not an
      // arbitrary map.
      tags?: string[];
      country?: string;
      source?: string;
      coach_id?: string;
      attribute_key?: string;
      attribute_value?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) => get<{ total: number; rows: Contact[] }>(`/contacts${qs(params)}`),
  createContact: (body: Record<string, unknown>) => post<{ contact: Contact }>("/contacts", body),
  updateContact: (id: string, body: Record<string, unknown>) =>
    patch<{ contact: Contact }>(`/contacts/${id}`, body),
  contactActivity: (id: string) =>
    get<{ contact: Contact; sends: Record<string, unknown>[]; events: Record<string, unknown>[] }>(
      `/contacts/${id}/activity`,
    ),
  unsubscribeContact: (id: string, channel: "email" | "sms", reason?: string) =>
    post<{ ok: boolean }>(`/contacts/${id}/unsubscribe`, { channel, reason }),

  // ---- saved segments (§6-G3, since shipped) -------------------------------
  // A named, reusable ContactFilters — "build a filter, save it, re-run it"
  // for the Audience workspace's SegmentBuilder. `filters` is forwarded
  // as-is to list_contacts() by the backend, so any key list_contacts adds
  // in the future needs no change here.
  segments: () => get<{ segments: SavedSegment[] }>("/segments"),
  createSegment: (body: { key?: string; name: string; description?: string; filters?: ContactFilters }) =>
    post<{ segment: SavedSegment }>("/segments", body),
  updateSegment: (
    id: string,
    body: Partial<{ name: string; description: string | null; filters: ContactFilters }>,
  ) => patch<{ segment: SavedSegment }>(`/segments/${id}`, body),
  deleteSegment: (id: string) => del<{ deleted: boolean; id: string }>(`/segments/${id}`),
  // Applies the segment's stored filters right now and refreshes its cached
  // last_count/last_run_at — a snapshot refresh, not a live subscription.
  runSegment: (id: string, params: { limit?: number; offset?: number } = {}) =>
    post<{ segment: SavedSegment; contacts: { total: number; rows: Contact[] } }>(
      `/segments/${id}/run${qs(params)}`,
    ),

  // ---- inbox --------------------------------------------------------------
  inbox: (
    params: {
      channel?: string;
      handled_status?: string;
      search?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) =>
    get<{ total: number; rows: InboundMessage[]; summary: InboxSummary }>(`/inbox${qs(params)}`),
  setHandled: (id: string, status: "open" | "closed") =>
    post<{ row: InboundMessage }>(`/inbox/${id}/handled`, { status }),
  retryForward: (id: string) => post<Record<string, unknown>>(`/inbox/${id}/retry-forward`),
  forwardPending: () => post<{ forwarded: number; failed?: number }>("/inbox/forward-pending"),

  // ---- pricing ------------------------------------------------------------
  rates: (enabledOnly = false) =>
    get<{
      rates: CountryRate[];
      allowed_prefixes: string[];
      email_cost_usd: number;
      note: string;
    }>(`/rates${qs({ enabled_only: enabledOnly })}`),
  upsertRate: (body: Partial<CountryRate> & { country_code: string }) =>
    post<{ rate: CountryRate }>("/rates", body),
  seedRates: (overwrite = false) =>
    post<{ seeded: number; skipped?: number }>(`/rates/seed${qs({ overwrite })}`),
  usage: (days = 30) =>
    get<{
      today: { sms: Overview["caps"]["sms"]; email: Overview["caps"]["email"] };
      history: { usage_date: string; channel: string; messages: number; segments: number; cost_usd: number }[];
    }>(`/usage${qs({ days })}`),
  estimate: (body: {
    body: string;
    campaign_id?: string;
    recipients?: number;
    steps?: number;
    message_type?: string;
  }) => post<{ message: MessageStats; cost: CostEstimate; caps: Overview["caps"]["sms"] }>("/estimate", body),

  // ---- test recipients ----------------------------------------------------
  testRecipients: () => get<{ recipients: TestRecipient[] }>("/test-recipients"),
  addTestRecipient: (body: { label: string; email?: string; phone?: string }) =>
    post<{ recipient: TestRecipient }>("/test-recipients", body),
  removeTestRecipient: (id: string) => del<{ removed: boolean }>(`/test-recipients/${id}`),

  // ---- seeding ------------------------------------------------------------
  seedPlan: () => get<Record<string, unknown>>("/seed/plan"),
  seed: (body: { dry_run: boolean; include_sms_template?: boolean }) =>
    post<Record<string, unknown>>("/seed", body),

  // ---- template library (§6-G4) --------------------------------------------
  templates: (params: { channel?: string; coach_id?: string } = {}) =>
    get<{ templates: MarketingTemplate[] }>(`/templates${qs(params)}`),
  template: (id: string) => get<{ template: MarketingTemplate }>(`/templates/${id}`),
  createTemplate: (body: Record<string, unknown>) =>
    post<{ template: MarketingTemplate }>("/templates", body),
  updateTemplate: (id: string, body: Record<string, unknown>) =>
    patch<{ template: MarketingTemplate }>(`/templates/${id}`, body),
  // A 'builtin' template cannot be deleted — the API refuses with a 422; the
  // gallery must not offer this action for one (see MarketingTemplate.source).
  deleteTemplate: (id: string) => del<{ deleted?: boolean; id?: string }>(`/templates/${id}`),
  applyTemplate: (id: string, stepId: string) =>
    post<{ step: Step; template_id: string }>(`/templates/${id}/apply`, { step_id: stepId }),
  saveStepAsTemplate: (stepId: string, body: Record<string, unknown>) =>
    post<{ template: MarketingTemplate }>(`/steps/${stepId}/save-as-template`, body),
};

// ---------------------------------------------------------------------------
// 31-day coaching lead drip — /api/admin/lead-drip/* (a separate FastAPI
// router with its own tables, proxied outside /admin/marketing/*). Its own
// small client rather than folding it into `request`/`marketingApi` above:
// different base path, and `GET /preview/{day}` returns raw HTML rather than
// JSON, which the shared `request()` helper doesn't need to know about.
// ---------------------------------------------------------------------------

const LEAD_DRIP_BASE = "/api/admin/lead-drip";

async function leadDripRequest<T>(
  path: string,
  init?: { method?: string; body?: unknown; raw?: boolean },
): Promise<T> {
  const response = await fetch(`${LEAD_DRIP_BASE}${path}`, {
    method: init?.method ?? "GET",
    cache: "no-store",
    headers: init?.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();

  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object" && "detail" in parsed) {
        detail = String((parsed as { detail: unknown }).detail);
      }
    } catch {
      if (text) detail = text;
    }
    throw new ApiError(detail, response.status);
  }

  // `/preview/{day}` is an HTMLResponse — the caller asks for the raw body
  // instead of a JSON parse.
  if (init?.raw) return text as unknown as T;
  if (!text) return null as unknown as T;
  return JSON.parse(text) as T;
}

export const leadDripApi = {
  status: () => leadDripRequest<LeadDripStatus>("/status"),
  enroll: (limit: number) => leadDripRequest<LeadDripEnrollResult>("/enroll", { method: "POST", body: { limit } }),
  tick: (body: { limit: number; dry_run: boolean }) =>
    leadDripRequest<LeadDripTickResult>("/tick", { method: "POST", body }),
  previewDay: (day: number, params: { coach_handle?: string; name?: string } = {}) =>
    leadDripRequest<string>(`/preview/${day}${qs(params)}`, { raw: true }),
  /**
   * Send the sequence to one address for approval. `days` omitted means all 31.
   * Sends real email from the server, so it works without a local Resend key,
   * and enrolls nobody.
   */
  testSend: (body: { to: string; coach_handle?: string; days?: number[]; name?: string }) =>
    leadDripRequest<LeadDripTestSendResult>("/test-send", { method: "POST", body }),
};

/** Blocks the editor can insert, with the shape each one starts as. */
export const BLOCK_PALETTE: { type: Block["type"]; label: string; make: () => Block }[] = [
  { type: "heading", label: "Heading", make: () => ({ type: "heading", text: "New heading", level: 2 }) },
  { type: "text", label: "Text", make: () => ({ type: "text", text: "Write something here." }) },
  { type: "button", label: "Button", make: () => ({ type: "button", label: "See coaching", url: "{{cta_url}}" }) },
  { type: "image", label: "Image", make: () => ({ type: "image", url: "", alt: "", width_pct: 100 }) },
  {
    type: "list",
    label: "List",
    make: () => ({ type: "list", style: "check", items: ["First point", "Second point"] }),
  },
  { type: "quote", label: "Quote", make: () => ({ type: "quote", text: "A client said something great.", author: "Client" }) },
  { type: "callout", label: "Callout", make: () => ({ type: "callout", title: "Note", text: "Something worth boxing out." }) },
  {
    type: "promo",
    label: "Promo code",
    make: () => ({
      type: "promo",
      headline: "{{discount}} off your first month",
      code: "{{promo_code}}",
      terms: "",
    }),
  },
  { type: "divider", label: "Divider", make: () => ({ type: "divider" }) },
  { type: "spacer", label: "Spacer", make: () => ({ type: "spacer", height: 24 }) },
  { type: "video", label: "Video", make: () => ({ type: "video", url: "", thumbnail_url: "" }) },
  { type: "columns", label: "Two columns", make: () => ({ type: "columns", columns: [[], []] }) },
  {
    type: "social",
    label: "Social links",
    make: () => ({ type: "social", links: [{ label: "Instagram", url: "https://instagram.com/" }] }),
  },
  { type: "html", label: "Custom HTML", make: () => ({ type: "html", html: "<p>Custom HTML</p>" }) },
];
