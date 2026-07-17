"use client";

import { useCallback, useEffect, useState } from "react";

import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";
import { TwoOnOnePresaleBlast } from "@/components/admin/TwoOnOnePresaleBlast";
import { WebinarFunnelPanel } from "@/components/admin/WebinarFunnelPanel";

const NOTIFICATIONS_API = "/api/admin/notifications";

interface Segment {
  key: string;
  label: string;
}

interface SendResult {
  segment: string;
  kind: string;
  candidates: number;
  sent: number;
  dry_run: boolean;
  queued: boolean;
}

const TITLE_MAX = 120;
const BODY_MAX = 500;

export default function AdminNotificationsPage() {
  const [segments, setSegments] = useState<Segment[]>([]);
  const [segment, setSegment] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [deepLink, setDeepLink] = useState("");

  const [loadingSegments, setLoadingSegments] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SendResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(NOTIFICATIONS_API, { cache: "no-store" });
        if (!res.ok) {
          throw new Error(
            res.status === 401
              ? "Admin login required."
              : `Failed to load segments (${res.status}).`,
          );
        }
        const json = (await res.json()) as { segments?: Segment[] };
        if (cancelled) return;
        const list = json.segments ?? [];
        setSegments(list);
        if (list.length > 0) setSegment(list[0].key);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load segments.");
        }
      } finally {
        if (!cancelled) setLoadingSegments(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const submit = useCallback(
    async (dryRun: boolean) => {
      setBusy(true);
      setError(null);
      setResult(null);
      try {
        const res = await fetch(NOTIFICATIONS_API, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            segment,
            title: title.trim(),
            body: body.trim(),
            deep_link: deepLink.trim() || null,
            dry_run: dryRun,
          }),
        });
        const json = (await res.json()) as SendResult & { detail?: string };
        if (!res.ok) {
          throw new Error(json.detail || `Request failed (${res.status}).`);
        }
        setResult(json);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Request failed.");
      } finally {
        setBusy(false);
      }
    },
    [segment, title, body, deepLink],
  );

  const canSubmit =
    !busy && !!segment && title.trim().length > 0 && body.trim().length > 0;

  const alreadyQueued = result?.queued === true;

  const segmentLabel =
    segments.find((s) => s.key === (result?.segment ?? segment))?.label ?? segment;

  return (
    <main className={`${ADMIN_PAGE_MAIN_CLASS} flex min-h-dvh flex-col`}>
      <AdminPageHeader title="Notifications" />

      <section className="mt-6 rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <h2 className="font-display text-lg font-bold text-text-primary sm:text-xl">
          Push broadcast
        </h2>

        <form
          className="mt-4 flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit(false);
          }}
        >
          <select
            id="segment"
            value={segment}
            disabled={loadingSegments || segments.length === 0}
            onChange={(e) => setSegment(e.target.value)}
            aria-label="Audience"
            className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50 disabled:opacity-60"
          >
            {loadingSegments ? (
              <option>Loading…</option>
            ) : (
              segments.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))
            )}
          </select>

          <input
            id="title"
            type="text"
            value={title}
            maxLength={TITLE_MAX}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title"
            className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
          />

          <textarea
            id="body"
            value={body}
            maxLength={BODY_MAX}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Message"
            rows={3}
            className="w-full resize-none rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
          />

          <input
            id="deepLink"
            type="text"
            value={deepLink}
            onChange={(e) => setDeepLink(e.target.value)}
            placeholder="Deep link (optional)"
            className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
          />

          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs text-text-muted">
              {title.length}/{TITLE_MAX} · {body.length}/{BODY_MAX}
            </span>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => submit(true)}
              className="rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary disabled:opacity-40"
            >
              {busy ? "…" : "Preview"}
            </button>
            <button
              type="submit"
              disabled={!canSubmit || alreadyQueued}
              className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-40"
            >
              {busy ? "…" : alreadyQueued ? "Sent" : "Send"}
            </button>
          </div>
        </form>

        {error ? <p className="text-sm text-red-400">{error}</p> : null}

        {result ? (
          <p className="text-sm text-text-secondary">
            {result.dry_run
              ? `Preview: ${result.candidates.toLocaleString()} users (${segmentLabel})`
              : `Queued — sending to ${result.candidates.toLocaleString()} users`}
          </p>
        ) : null}
      </section>

      <TwoOnOnePresaleBlast />

      <WebinarFunnelPanel />
    </main>
  );
}
