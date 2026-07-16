"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, MessageCircle, Wrench } from "lucide-react";

export interface CoachingCoachLink {
  coach_id: string;
  coach_name: string | null;
  client_id: string | null;
  linked: boolean;
  can_chat: boolean;
  issue: string | null;
}

export interface CoachingIssue {
  coach_id: string | null;
  coach_name: string | null;
  issue: string;
  blocks_chat: boolean;
}

export interface CoachingStatus {
  linked: boolean;
  has_chat_blocker: boolean;
  communities: {
    id: string;
    name: string | null;
    coach_id: string | null;
    role: string | null;
  }[];
  coaches: CoachingCoachLink[];
  issues: CoachingIssue[];
}

const ISSUE_LABELS: Record<string, string> = {
  not_linked: "No roster link — chat shows “couldn't connect your coaching account”",
  email_conflict: "Email tied to another account — needs manual reset",
  partial_jacob_nuno: "Linked to one Jacob & Nuno coach but not both",
};

function issueLabel(issue: string): string {
  return ISSUE_LABELS[issue] ?? issue;
}

export function UserCoachingPanel({
  userId,
  coaching,
  onRepaired,
}: {
  userId: string;
  coaching: CoachingStatus | null | undefined;
  onRepaired?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [local, setLocal] = useState<CoachingStatus | null | undefined>(coaching);

  const status = local ?? coaching;

  const repair = useCallback(async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/coaching/link-health/repair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profile_id: userId }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(
          typeof body.detail === "string" ? body.detail : `HTTP ${res.status}`,
        );
      }
      const data = (await res.json()) as {
        repaired_count?: number;
        still_blocked?: number;
        status?: CoachingStatus;
      };
      if (data.status) setLocal(data.status);
      setNotice(
        data.repaired_count
          ? `Repaired ${data.repaired_count} coach link${data.repaired_count === 1 ? "" : "s"}.`
          : data.still_blocked
            ? "Still blocked — may need email conflict reset."
            : "Links look healthy.",
      );
      onRepaired?.();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [onRepaired, userId]);

  if (!status) {
    return (
      <p className="text-sm text-text-muted">No coaching data for this user.</p>
    );
  }

  const blocked = status.has_chat_blocker || status.issues.length > 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {blocked ? (
            <AlertTriangle size={18} className="text-amber-400" />
          ) : status.linked ? (
            <CheckCircle2 size={18} className="text-emerald-400" />
          ) : (
            <MessageCircle size={18} className="text-text-muted" />
          )}
          <span className="text-sm font-semibold text-text-primary">
            {blocked
              ? "Chat may be blocked"
              : status.linked
                ? "Coaching linked"
                : "Not in coaching"}
          </span>
        </div>
        {blocked || status.communities.length > 0 ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void repair()}
            className="inline-flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary/20 disabled:opacity-50"
          >
            <Wrench size={14} />
            {busy ? "Repairing…" : "Repair links"}
          </button>
        ) : null}
      </div>

      {notice ? (
        <p className="rounded-lg border border-border-soft bg-surface-muted/50 px-3 py-2 text-xs text-text-secondary">
          {notice}
        </p>
      ) : null}

      {status.issues.length > 0 ? (
        <ul className="space-y-2">
          {status.issues.map((issue, idx) => (
            <li
              key={`${issue.coach_id ?? "jn"}-${idx}`}
              className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100"
            >
              <span className="font-semibold">
                {issue.coach_name ?? "Coaching"}
              </span>
              {" — "}
              {issueLabel(issue.issue)}
            </li>
          ))}
        </ul>
      ) : null}

      {status.communities.length > 0 ? (
        <section>
          <h4 className="text-[10px] font-bold uppercase tracking-[0.18em] text-text-muted">
            Communities
          </h4>
          <ul className="mt-2 space-y-1 text-sm">
            {status.communities.map((c) => (
              <li key={c.id} className="text-text-secondary">
                {c.name ?? "Community"}
                {c.role ? (
                  <span className="text-text-muted"> · {c.role}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {status.coaches.length > 0 ? (
        <section>
          <h4 className="text-[10px] font-bold uppercase tracking-[0.18em] text-text-muted">
            Coach roster
          </h4>
          <div className="mt-2 overflow-hidden rounded-lg border border-border-soft">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border-soft bg-surface-muted/50 text-[10px] uppercase text-text-muted">
                  <th className="px-3 py-2">Coach</th>
                  <th className="px-3 py-2">Client</th>
                  <th className="px-3 py-2">Chat</th>
                </tr>
              </thead>
              <tbody>
                {status.coaches.map((c) => (
                  <tr
                    key={c.coach_id}
                    className="border-b border-border-soft/60 last:border-0"
                  >
                    <td className="px-3 py-2 text-text-primary">
                      {c.coach_name ?? c.coach_id.slice(0, 8)}
                    </td>
                    <td className="px-3 py-2 font-mono text-[10px] text-text-muted">
                      {c.client_id ? c.client_id.slice(0, 8) + "…" : "—"}
                    </td>
                    <td className="px-3 py-2">
                      {c.can_chat ? (
                        <span className="text-emerald-400">OK</span>
                      ) : (
                        <span className="text-amber-400">Blocked</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <p className="text-xs text-text-muted">
        <Link
          href={`/admin/coaching?tab=link-health`}
          className="text-primary hover:underline"
        >
          Open link health dashboard
        </Link>
        {" "}for bulk repair and all stuck members.
      </p>
    </div>
  );
}
