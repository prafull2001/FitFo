import type {
  CoachingReferralAnalytics,
  CoachingReferralConverter,
  CoachingReferralDashboard,
  CoachingReferralFunnel,
  CoachingReferralLink,
  CoachingReferralTimeseries,
  ReferralCsvPeriod,
  ReferralInteraction,
  ReferralInteractionsResponse,
} from "@/lib/coachingApi";

export interface AdminReferralPerson {
  key?: string;
  creator_email?: string | null;
  creator_name?: string | null;
  coach_handle?: string;
  link_count: number;
  clicks: number;
  payments: number;
  arr_cents?: number;
  creator_count?: number;
}

export interface AdminReferralsMaster extends Omit<CoachingReferralDashboard, "view"> {
  view: "admin_master" | "admin_creator" | "admin_coach" | "admin_coach_viewer";
  creators?: AdminReferralPerson[];
  coaches?: AdminReferralPerson[];
  partner_links?: CoachingReferralLink[] | null;
  own_totals?: CoachingReferralDashboard["own_totals"];
  partner_totals?: CoachingReferralDashboard["partner_totals"];
  own_funnel?: CoachingReferralFunnel | null;
  partner_funnel?: CoachingReferralFunnel | null;
  own_timeseries?: CoachingReferralTimeseries | null;
  converters?: CoachingReferralConverter[] | null;
  analytics?: CoachingReferralAnalytics | null;
}

async function adminReferralsApi<T>(path: string): Promise<T> {
  const res = await fetch(path, { cache: "no-store" });
  const body = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
  if (!res.ok) {
    const detail = typeof body.detail === "string" ? body.detail : `HTTP ${res.status}`;
    throw new Error(detail);
  }
  return body as T;
}

export async function fetchAdminReferralsMaster(): Promise<AdminReferralsMaster> {
  return adminReferralsApi<AdminReferralsMaster>("/api/admin/referrals/master");
}

export async function fetchAdminReferralsDashboard(
  params: URLSearchParams,
): Promise<AdminReferralsMaster> {
  return adminReferralsApi<AdminReferralsMaster>(`/api/admin/referrals/dashboard?${params}`);
}

export async function fetchAdminReferralInteractions(
  params: URLSearchParams,
): Promise<ReferralInteractionsResponse> {
  return adminReferralsApi<ReferralInteractionsResponse>(
    `/api/admin/referrals/interactions?${params}`,
  );
}

export function adminReferralMasterCsvUrl(
  scope: URLSearchParams,
  period?: ReferralCsvPeriod,
): string {
  const q = new URLSearchParams(scope);
  if (period && period !== "lifetime") {
    q.set("days", String(period));
  }
  return `/api/admin/referrals/export/master?${q.toString()}`;
}
