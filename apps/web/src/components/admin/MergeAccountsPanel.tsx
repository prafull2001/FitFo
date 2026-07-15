"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, GitMerge, Loader2, Search } from "lucide-react";

import { AdminConfirmModal } from "@/components/admin/AdminConfirmModal";

interface MergeProfileSummary {
  id: string;
  username: string | null;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  has_apple: boolean;
  has_google: boolean;
  has_password: boolean;
  created_at?: string | null;
  subscription?: {
    status: string | null;
    product_id?: string | null;
    has_subscription_state?: boolean;
    has_revenuecat_user?: boolean;
  };
}

interface MergePreview {
  ok: boolean;
  target: MergeProfileSummary;
  source: MergeProfileSummary;
  auth_transferred: string[];
  auth_discarded: string[];
  warnings: string[];
}

interface SearchHit {
  profile: {
    id: string;
    username: string | null;
    full_name: string | null;
    email: string | null;
    apple_user_id?: string | null;
  };
  revenuecat?: { subscription_status?: string | null } | null;
  subscription?: { status?: string | null } | null;
}

function labelFor(user: MergeProfileSummary) {
  if (user.username) return `@${user.username}`;
  if (user.full_name) return user.full_name;
  if (user.email) return user.email;
  return user.id.slice(0, 8);
}

function authChips(user: MergeProfileSummary) {
  const chips: string[] = [];
  if (user.has_apple) chips.push("Apple");
  if (user.has_google) chips.push("Google");
  if (user.has_password) chips.push("Password");
  if (user.phone) chips.push("Phone");
  if (user.email) chips.push("Email");
  return chips.length ? chips : ["No sign-in methods"];
}

function AccountCard({
  title,
  user,
  accent,
}: {
  title: string;
  user: MergeProfileSummary;
  accent: "keep" | "discard";
}) {
  const sub = user.subscription?.status;
  return (
    <div
      className={
        accent === "keep"
          ? "rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3"
          : "rounded-lg border border-red-500/30 bg-red-500/5 p-3"
      }
    >
      <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-text-muted">
        {title}
      </p>
      <p className="mt-1 font-semibold text-text-primary">{labelFor(user)}</p>
      <p className="mt-0.5 font-mono text-[11px] text-text-muted">{user.id}</p>
      <div className="mt-2 flex flex-wrap gap-1">
        {authChips(user).map((chip) => (
          <span
            key={chip}
            className="rounded bg-surface-elevated px-1.5 py-0.5 text-[10px] text-text-secondary"
          >
            {chip}
          </span>
        ))}
      </div>
      {sub ? (
        <p className="mt-2 text-xs text-text-secondary">
          Sub: <span className="font-medium text-text-primary">{sub}</span>
          {user.subscription?.product_id
            ? ` · ${user.subscription.product_id}`
            : null}
        </p>
      ) : (
        <p className="mt-2 text-xs text-text-muted">No subscription on file</p>
      )}
    </div>
  );
}

async function readApiError(res: Response) {
  const body = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
  return typeof body.detail === "string" ? body.detail : `HTTP ${res.status}`;
}

export function MergeAccountsPanel({
  keepUserId,
  keepUsername,
  onMerged,
}: {
  keepUserId: string;
  keepUsername?: string | null;
  onMerged: () => void;
}) {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [discardId, setDiscardId] = useState<string | null>(null);
  const [swapped, setSwapped] = useState(false);
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);

  const targetId = swapped && discardId ? discardId : keepUserId;
  const sourceId = swapped ? keepUserId : discardId;

  const loadPreview = useCallback(async (target: string, source: string) => {
    setPreviewLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/admin/users/recovery/merge-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_user_id: target,
          source_user_id: source,
        }),
      });
      if (!res.ok) throw new Error(await readApiError(res));
      setPreview((await res.json()) as MergePreview);
    } catch (e) {
      setPreview(null);
      setError(e instanceof Error ? e.message : "Preview failed.");
    } finally {
      setPreviewLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!sourceId || sourceId === targetId) {
      setPreview(null);
      return;
    }
    void loadPreview(targetId, sourceId);
  }, [loadPreview, sourceId, targetId]);

  const runSearch = async () => {
    const needle = query.trim();
    if (!needle) return;
    setSearching(true);
    setError(null);
    setSuccess(null);
    try {
      const params = new URLSearchParams({
        search: needle,
        limit: "8",
        offset: "0",
        sort: "signed_up",
        direction: "desc",
      });
      const res = await fetch(`/api/admin/users?${params}`, { cache: "no-store" });
      if (!res.ok) throw new Error(await readApiError(res));
      const data = (await res.json()) as { users: SearchHit[] };
      setHits(
        (data.users || []).filter((u) => u.profile?.id && u.profile.id !== keepUserId),
      );
    } catch (e) {
      setHits([]);
      setError(e instanceof Error ? e.message : "Search failed.");
    } finally {
      setSearching(false);
    }
  };

  const runMerge = async () => {
    if (!sourceId || sourceId === targetId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/users/recovery/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_user_id: targetId,
          source_user_id: sourceId,
          confirm: true,
        }),
      });
      if (!res.ok) throw new Error(await readApiError(res));
      const body = (await res.json()) as {
        message?: string;
        auth_transferred?: string[];
      };
      const transferred = (body.auth_transferred || []).join(", ");
      setSuccess(
        transferred
          ? `${body.message || "Merged."} Moved: ${transferred}.`
          : body.message || "Accounts merged.",
      );
      setConfirmOpen(false);
      setDiscardId(null);
      setHits([]);
      setQuery("");
      setPreview(null);
      setSwapped(false);
      onMerged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Merge failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-lg border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
            Merge accounts
          </h3>
          <p className="mt-1 text-xs text-text-secondary">
            Keep{" "}
            <span className="font-medium text-text-primary">
              {keepUsername ? `@${keepUsername}` : keepUserId.slice(0, 8)}
            </span>{" "}
            and fold a duplicate into it (Apple / Google / phone / history). The
            discarded account is permanently deleted.
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void runSearch();
          }}
          placeholder="Find duplicate: username, email, Apple ID, UUID…"
          className="h-9 flex-1 rounded-lg border border-border-soft bg-surface-elevated px-3 text-sm text-text-primary placeholder:text-text-muted"
        />
        <button
          type="button"
          onClick={() => void runSearch()}
          disabled={searching || !query.trim()}
          className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-surface-elevated px-3 text-sm font-medium text-text-primary disabled:opacity-50"
        >
          {searching ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Search size={14} />
          )}
          Search
        </button>
      </div>

      {hits.length > 0 ? (
        <ul className="mt-2 max-h-40 overflow-auto rounded-lg border border-border-soft divide-y divide-border-soft">
          {hits.map((hit) => {
            const p = hit.profile;
            const selected = discardId === p.id;
            const sub =
              hit.subscription?.status || hit.revenuecat?.subscription_status || null;
            return (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => {
                    setDiscardId(p.id);
                    setSwapped(false);
                    setSuccess(null);
                  }}
                  className={`flex w-full items-start justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface-elevated ${
                    selected ? "bg-surface-elevated" : ""
                  }`}
                >
                  <span>
                    <span className="font-medium text-text-primary">
                      {p.username ? `@${p.username}` : p.full_name || "No username"}
                    </span>
                    {p.email ? (
                      <span className="ml-2 text-xs text-text-muted">{p.email}</span>
                    ) : null}
                    <span className="mt-0.5 block font-mono text-[10px] text-text-muted">
                      {p.id}
                    </span>
                  </span>
                  <span className="shrink-0 text-[10px] text-text-muted">
                    {p.apple_user_id ? "Apple · " : ""}
                    {sub || "no sub"}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {previewLoading ? (
        <p className="mt-3 flex items-center gap-2 text-xs text-text-muted">
          <Loader2 size={12} className="animate-spin" /> Loading merge preview…
        </p>
      ) : null}

      {preview ? (
        <div className="mt-3 space-y-3">
          <div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
            <AccountCard title="Keep" user={preview.target} accent="keep" />
            <button
              type="button"
              onClick={() => setSwapped((v) => !v)}
              className="mx-auto inline-flex h-9 w-9 items-center justify-center rounded-full border border-border-soft text-text-muted hover:text-text-primary"
              title="Swap keep / discard"
            >
              <ArrowLeftRight size={14} />
            </button>
            <AccountCard title="Discard" user={preview.source} accent="discard" />
          </div>

          {preview.auth_transferred.length > 0 ? (
            <p className="text-xs text-text-secondary">
              Will move onto kept account:{" "}
              <span className="font-medium text-text-primary">
                {preview.auth_transferred.join(", ")}
              </span>
            </p>
          ) : (
            <p className="text-xs text-text-muted">
              No new sign-in methods to move (kept account already has them, or
              discarded has none).
            </p>
          )}

          {preview.auth_discarded.length > 0 ? (
            <p className="text-xs text-amber-400">
              Will be lost (kept account already has these):{" "}
              {preview.auth_discarded.join(", ")}
            </p>
          ) : null}

          {preview.warnings.map((w) => (
            <p key={w} className="text-xs text-amber-400">
              {w}
            </p>
          ))}

          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white"
          >
            <GitMerge size={14} />
            Merge into kept account
          </button>
        </div>
      ) : null}

      {error ? <p className="mt-2 text-sm text-red-400">{error}</p> : null}
      {success ? <p className="mt-2 text-sm text-emerald-400">{success}</p> : null}

      <AdminConfirmModal
        open={confirmOpen}
        title="Merge accounts permanently?"
        confirmLabel="Merge & delete duplicate"
        variant="danger"
        busy={busy}
        onCancel={() => {
          if (!busy) setConfirmOpen(false);
        }}
        onConfirm={() => void runMerge()}
      >
        {preview ? (
          <>
            Keep <strong>{labelFor(preview.target)}</strong> and permanently delete{" "}
            <strong>{labelFor(preview.source)}</strong>. Workout history moves over;
            kept username / settings win. This cannot be undone.
          </>
        ) : (
          "This cannot be undone."
        )}
      </AdminConfirmModal>
    </section>
  );
}
