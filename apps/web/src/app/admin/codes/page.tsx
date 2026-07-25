"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, KeyRound, Plus, RefreshCw, Ticket } from "lucide-react";

import {
  AdminPageHeader,
  ADMIN_PAGE_MAIN_CLASS,
} from "@/components/admin/AdminPageHeader";

const CODES_API = "/api/admin/codes";
const COMMUNITIES_API = "/api/admin/coaching/communities";

interface ProCode {
  id: string;
  code_type: "pro_trial" | "pro_pass";
  code: string;
  label: string | null;
  trial_days: number | null;
  expires_at: string | null;
  offering_id: string | null;
  active: boolean;
  redemption_count: number;
  notes: string | null;
  created_at: string;
}

type ClaimPlanTier = "low_tier" | "high_tier";

interface CoachingClaim {
  entitlement_id: string;
  claim_code: string;
  email: string | null;
  tier?: string | null;
  claimed: boolean;
  claimed_at: string | null;
  access_active: boolean;
  status: string | null;
  created_at: string | null;
  source: string | null;
  community: { id: string | null; name: string | null };
  coach: { id: string | null; name: string | null; handle: string | null };
}

interface CommunityOption {
  id: string;
  name: string;
  coach?: { id?: string | null; name?: string | null; handle?: string | null };
}

interface CodesPayload {
  pro_codes: ProCode[];
  coaching_claims: CoachingClaim[];
  env_pro_trial_codes?: string;
  env_pro_pass_codes?: string;
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    /* ignore */
  }
}

function formatCommunityOption(community: CommunityOption): string {
  const name = (community.name || "").trim();
  const coachName = community.coach?.name?.trim();
  const handle = community.coach?.handle?.trim();
  const isGenericName = name.toLowerCase() === "coaching community";
  if (!isGenericName) {
    return name || coachName || handle || "Community";
  }
  const coachLabel = coachName || (handle ? `@${handle}` : "");
  return coachLabel ? `${name} — ${coachLabel}` : name;
}

function formatClaimTier(tier: string | null | undefined): string {
  if (tier === "low_tier") return "Community · $30";
  if (tier === "high_tier") return "2:1 Coaching · $100";
  return "—";
}

export default function AdminCodesPage() {
  const [data, setData] = useState<CodesPayload | null>(null);
  const [communities, setCommunities] = useState<CommunityOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [lastMinted, setLastMinted] = useState<string | null>(null);

  const [trialCode, setTrialCode] = useState("");
  const [trialLabel, setTrialLabel] = useState("");
  const [trialDays, setTrialDays] = useState("3");
  const [trialExpires, setTrialExpires] = useState("");

  const [passCode, setPassCode] = useState("");
  const [passLabel, setPassLabel] = useState("");

  const [communityId, setCommunityId] = useState("");
  const [claimTier, setClaimTier] = useState<ClaimPlanTier>("low_tier");
  const [claimEmail, setClaimEmail] = useState("");
  const [claimNotes, setClaimNotes] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [codesRes, communitiesRes] = await Promise.all([
        fetch(CODES_API, { cache: "no-store" }),
        fetch(COMMUNITIES_API, { cache: "no-store" }),
      ]);
      if (!codesRes.ok) {
        throw new Error(`Codes request failed (${codesRes.status})`);
      }
      const payload = (await codesRes.json()) as CodesPayload;
      setData(payload);
      if (communitiesRes.ok) {
        const communityPayload = await communitiesRes.json();
        const loaded = Array.isArray(communityPayload)
          ? (communityPayload as CommunityOption[])
          : ((communityPayload as { communities?: CommunityOption[] }).communities ??
            []);
        setCommunities(loaded);
        setCommunityId((current) => current || loaded[0]?.id || "");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load codes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const trialCodes = useMemo(
    () => (data?.pro_codes ?? []).filter((row) => row.code_type === "pro_trial"),
    [data],
  );
  const passCodes = useMemo(
    () => (data?.pro_codes ?? []).filter((row) => row.code_type === "pro_pass"),
    [data],
  );

  const createProTrial = async () => {
    setBusy("pro-trial");
    setError(null);
    try {
      const res = await fetch("/api/admin/codes/pro-trial", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: trialCode.trim() || null,
          label: trialLabel.trim() || null,
          trial_days: Number.parseInt(trialDays, 10) || 3,
          expires_at: trialExpires.trim() || null,
        }),
      });
      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload.detail || "Could not create Pro trial code.");
      }
      setLastMinted(payload.code?.code ?? null);
      setTrialCode("");
      setTrialLabel("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create code.");
    } finally {
      setBusy(null);
    }
  };

  const createProPass = async () => {
    setBusy("pro-pass");
    setError(null);
    try {
      const res = await fetch("/api/admin/codes/pro-pass", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: passCode.trim() || null,
          label: passLabel.trim() || null,
        }),
      });
      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload.detail || "Could not create Pro pass code.");
      }
      setLastMinted(payload.code?.code ?? null);
      setPassCode("");
      setPassLabel("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create code.");
    } finally {
      setBusy(null);
    }
  };

  const createCoachingClaim = async () => {
    if (!communityId) {
      setError("Pick a community first.");
      return;
    }
    setBusy("coaching-claim");
    setError(null);
    try {
      const res = await fetch("/api/admin/codes/coaching-claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          community_id: communityId,
          tier: claimTier,
          email: claimEmail.trim() || null,
          notes: claimNotes.trim() || null,
        }),
      });
      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload.detail || "Could not mint coaching claim code.");
      }
      setLastMinted(payload.claim_code ?? null);
      setClaimEmail("");
      setClaimNotes("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mint claim code.");
    } finally {
      setBusy(null);
    }
  };

  const toggleCode = async (id: string, active: boolean) => {
    setBusy(id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/codes/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active }),
      });
      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload.detail || "Could not update code.");
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update code.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className={ADMIN_PAGE_MAIN_CLASS}>
      <AdminPageHeader
        title="Codes"
        description="Create FitFo Pro trial/pass codes and coaching claim codes for the app — no env redeploy needed for dashboard-created Pro codes."
        actions={
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="flex items-center gap-2 rounded-lg border border-border-soft bg-surface px-3 py-2 text-sm font-medium text-text-secondary transition hover:bg-surface-muted hover:text-text-primary disabled:opacity-50"
          >
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
        }
      />

      {error ? (
        <div className="mt-6 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      {lastMinted ? (
        <div className="mt-6 flex items-center justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          <span>
            Created code: <strong className="font-mono">{lastMinted}</strong>
          </span>
          <button
            type="button"
            onClick={() => void copyText(lastMinted)}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-400/30 px-2 py-1 text-xs"
          >
            <Copy size={13} />
            Copy
          </button>
        </div>
      ) : null}

      {(data?.env_pro_trial_codes || data?.env_pro_pass_codes) ? (
        <p className="mt-6 text-xs text-text-muted">
          Env codes still work alongside dashboard codes — trial:{" "}
          <span className="font-mono">{data?.env_pro_trial_codes || "none"}</span>
          {" · "}
          pass: <span className="font-mono">{data?.env_pro_pass_codes || "none"}</span>
        </p>
      ) : null}

      <div className="mt-8 grid gap-6 xl:grid-cols-3">
        <section className="rounded-2xl border border-border-soft bg-surface/60 p-5">
          <div className="mb-4 flex items-center gap-2">
            <Ticket size={16} className="text-primary" />
            <h2 className="text-sm font-medium text-text-primary">FitFo Pro trial</h2>
          </div>
          <p className="mb-4 text-xs text-text-muted">
            Timed Pro access entered in the app paywall. Leave code blank to auto-generate.
          </p>
          <div className="space-y-3">
            <input
              value={trialCode}
              onChange={(e) => setTrialCode(e.target.value.toUpperCase())}
              placeholder="Custom code (optional)"
              className="w-full rounded-lg border border-border-soft bg-surface px-3 py-2 text-sm"
            />
            <input
              value={trialLabel}
              onChange={(e) => setTrialLabel(e.target.value)}
              placeholder="Label (e.g. Parker TikTok)"
              className="w-full rounded-lg border border-border-soft bg-surface px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                value={trialDays}
                onChange={(e) => setTrialDays(e.target.value)}
                placeholder="Trial days"
                className="rounded-lg border border-border-soft bg-surface px-3 py-2 text-sm"
              />
              <input
                value={trialExpires}
                onChange={(e) => setTrialExpires(e.target.value)}
                placeholder="Expires (ISO, optional)"
                className="rounded-lg border border-border-soft bg-surface px-3 py-2 text-sm"
              />
            </div>
            <button
              type="button"
              disabled={busy === "pro-trial"}
              onClick={() => void createProTrial()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              <Plus size={15} />
              {busy === "pro-trial" ? "Creating…" : "Create trial code"}
            </button>
          </div>
        </section>

        <section className="rounded-2xl border border-border-soft bg-surface/60 p-5">
          <div className="mb-4 flex items-center gap-2">
            <KeyRound size={16} className="text-primary" />
            <h2 className="text-sm font-medium text-text-primary">FitFo Pro pass</h2>
          </div>
          <p className="mb-4 text-xs text-text-muted">
            Permanent free Pro (creator pass). Leave code blank to auto-generate.
          </p>
          <div className="space-y-3">
            <input
              value={passCode}
              onChange={(e) => setPassCode(e.target.value.toUpperCase())}
              placeholder="Custom code (optional)"
              className="w-full rounded-lg border border-border-soft bg-surface px-3 py-2 text-sm"
            />
            <input
              value={passLabel}
              onChange={(e) => setPassLabel(e.target.value)}
              placeholder="Label"
              className="w-full rounded-lg border border-border-soft bg-surface px-3 py-2 text-sm"
            />
            <button
              type="button"
              disabled={busy === "pro-pass"}
              onClick={() => void createProPass()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              <Plus size={15} />
              {busy === "pro-pass" ? "Creating…" : "Create pass code"}
            </button>
          </div>
        </section>

        <section className="rounded-2xl border border-border-soft bg-surface/60 p-5">
          <div className="mb-4 flex items-center gap-2">
            <Ticket size={16} className="text-primary" />
            <h2 className="text-sm font-medium text-text-primary">Coaching claim code</h2>
          </div>
          <p className="mb-4 text-xs text-text-muted">
            Short code the athlete enters in the app under “Have an access code?” Pick
            the community and plan ($30 Community or $100 2:1) so the app opens the
            right flow.
          </p>
          <div className="space-y-3">
            <select
              value={communityId}
              onChange={(e) => setCommunityId(e.target.value)}
              className="w-full rounded-lg border border-border-soft bg-surface px-3 py-2 text-sm"
            >
              {communities.length === 0 ? (
                <option value="">No active communities</option>
              ) : (
                communities.map((community) => (
                  <option key={community.id} value={community.id}>
                    {formatCommunityOption(community)}
                  </option>
                ))
              )}
            </select>
            <select
              value={claimTier}
              onChange={(e) => setClaimTier(e.target.value as ClaimPlanTier)}
              className="w-full rounded-lg border border-border-soft bg-surface px-3 py-2 text-sm"
            >
              <option value="low_tier">Community · $30/mo</option>
              <option value="high_tier">2:1 Coaching · $100/mo</option>
            </select>
            <input
              value={claimEmail}
              onChange={(e) => setClaimEmail(e.target.value)}
              placeholder="Buyer email (optional)"
              className="w-full rounded-lg border border-border-soft bg-surface px-3 py-2 text-sm"
            />
            <input
              value={claimNotes}
              onChange={(e) => setClaimNotes(e.target.value)}
              placeholder="Internal note (optional)"
              className="w-full rounded-lg border border-border-soft bg-surface px-3 py-2 text-sm"
            />
            <button
              type="button"
              disabled={busy === "coaching-claim" || !communityId}
              onClick={() => void createCoachingClaim()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              <Plus size={15} />
              {busy === "coaching-claim" ? "Minting…" : "Mint claim code"}
            </button>
          </div>
        </section>
      </div>

      {!loading && data ? (
        <div className="mt-10 space-y-8">
          <CodeTable
            title="Pro trial codes"
            rows={trialCodes}
            busy={busy}
            onToggle={toggleCode}
          />
          <CodeTable
            title="Pro pass codes"
            rows={passCodes}
            busy={busy}
            onToggle={toggleCode}
          />
          <CoachingClaimTable claims={data.coaching_claims ?? []} />
        </div>
      ) : loading ? (
        <p className="mt-10 text-center text-sm text-text-muted">Loading codes…</p>
      ) : null}
    </main>
  );
}

function CodeTable({
  title,
  rows,
  busy,
  onToggle,
}: {
  title: string;
  rows: ProCode[];
  busy: string | null;
  onToggle: (id: string, active: boolean) => void;
}) {
  return (
    <section className="rounded-2xl border border-border-soft bg-surface/60 p-5">
      <h3 className="mb-4 text-sm font-medium text-text-primary">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-xs text-text-muted">No dashboard codes yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="text-text-muted">
              <tr>
                <th className="py-2 pr-3 font-medium">Code</th>
                <th className="py-2 pr-3 font-medium">Label</th>
                <th className="py-2 pr-3 font-medium">Trial</th>
                <th className="py-2 pr-3 font-medium">Redemptions</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-border-soft/70">
                  <td className="py-2 pr-3 font-mono text-text-primary">{row.code}</td>
                  <td className="py-2 pr-3 text-text-secondary">{row.label || "—"}</td>
                  <td className="py-2 pr-3 text-text-secondary">
                    {row.code_type === "pro_trial"
                      ? `${row.trial_days ?? 3} days`
                      : "Permanent"}
                  </td>
                  <td className="py-2 pr-3 tabular-nums">{row.redemption_count}</td>
                  <td className="py-2 pr-3">
                    {row.active ? (
                      <span className="text-emerald-300">Active</span>
                    ) : (
                      <span className="text-text-muted">Disabled</span>
                    )}
                  </td>
                  <td className="py-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void copyText(row.code)}
                        className="rounded border border-border-soft px-2 py-1"
                      >
                        Copy
                      </button>
                      <button
                        type="button"
                        disabled={busy === row.id}
                        onClick={() => void onToggle(row.id, !row.active)}
                        className="rounded border border-border-soft px-2 py-1"
                      >
                        {row.active ? "Disable" : "Enable"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function CoachingClaimTable({ claims }: { claims: CoachingClaim[] }) {
  return (
    <section className="rounded-2xl border border-border-soft bg-surface/60 p-5">
      <h3 className="mb-4 text-sm font-medium text-text-primary">
        Recent coaching claim codes
      </h3>
      {claims.length === 0 ? (
        <p className="text-xs text-text-muted">No claim codes yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="text-text-muted">
              <tr>
                <th className="py-2 pr-3 font-medium">Code</th>
                <th className="py-2 pr-3 font-medium">Community</th>
                <th className="py-2 pr-3 font-medium">Plan</th>
                <th className="py-2 pr-3 font-medium">Coach</th>
                <th className="py-2 pr-3 font-medium">Email</th>
                <th className="py-2 pr-3 font-medium">Claimed</th>
                <th className="py-2 pr-3 font-medium">Created</th>
                <th className="py-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {claims.map((row) => (
                <tr key={row.entitlement_id} className="border-t border-border-soft/70">
                  <td className="py-2 pr-3 font-mono text-text-primary">
                    {row.claim_code}
                  </td>
                  <td className="py-2 pr-3 text-text-secondary">
                    {row.community?.name || "—"}
                  </td>
                  <td className="py-2 pr-3 text-text-secondary">
                    {formatClaimTier(row.tier)}
                  </td>
                  <td className="py-2 pr-3 text-text-secondary">
                    {row.coach?.name || row.coach?.handle || "—"}
                  </td>
                  <td className="py-2 pr-3 text-text-secondary">{row.email || "—"}</td>
                  <td className="py-2 pr-3">
                    {row.claimed ? (
                      <span className="text-emerald-300">Yes</span>
                    ) : (
                      <span className="text-amber-200">Pending</span>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-text-secondary">
                    {fmtDate(row.created_at)}
                  </td>
                  <td className="py-2">
                    <button
                      type="button"
                      onClick={() => void copyText(row.claim_code)}
                      className="rounded border border-border-soft px-2 py-1"
                    >
                      Copy
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
