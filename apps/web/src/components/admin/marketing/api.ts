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
  CostEstimate,
  CountryRate,
  Enrollment,
  InboundMessage,
  InboxSummary,
  LeadList,
  MarketingSettings,
  MessageStats,
  Overview,
  PreviewResult,
  Readiness,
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
    throw new ApiError(detail, response.status);
  }
  return payload as T;
}

const get = <T,>(path: string) => request<T>(path);
const post = <T,>(path: string, body?: unknown) => request<T>(path, { method: "POST", body: body ?? {} });
const patch = <T,>(path: string, body: unknown) => request<T>(path, { method: "PATCH", body });
const del = <T,>(path: string) => request<T>(path, { method: "DELETE" });

const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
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
