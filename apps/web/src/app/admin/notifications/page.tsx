"use client";

import { useCallback, useEffect, useState } from "react";

import { TwoOnOnePresaleBlast } from "@/components/admin/TwoOnOnePresaleBlast";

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

  const segmentLabel =
    segments.find((s) => s.key === (result?.segment ?? segment))?.label ?? segment;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[1600px] flex-col px-4 py-6 sm:px-6 lg:px-10">
      <header className="shrink-0 border-b border-border-soft pb-5">
        <h1
          className="text-2xl font-bold tracking-tight text-text-primary sm:text-[28px]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Push notifications
        </h1>
      </header>

      <section className="mt-6 rounded-2xl border border-border bg-surface/60 p-5 sm:p-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-primary">
            Push
          </p>
          <h2
            className="mt-1 text-2xl font-bold text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Custom broadcast
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm text-text-secondary">
            Send a one-off push to a segment. Preview counts the audience without
            delivering.
          </p>
        </div>

        <form
          className="mt-5 flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            submit(false);
          }}
        >
          <div>
            <label
              htmlFor="segment"
              className="block text-sm font-semibold text-text-primary"
            >
              Audience
            </label>
            <select
              id="segment"
              value={segment}
              disabled={loadingSegments || segments.length === 0}
              onChange={(e) => setSegment(e.target.value)}
              className="mt-2 w-full rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text-primary outline-none focus:border-primary/50 disabled:opacity-60"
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
          </div>

          <div>
            <div className="flex items-baseline justify-between">
              <label
                htmlFor="title"
                className="block text-sm font-semibold text-text-primary"
              >
                Title
              </label>
              <span className="text-xs text-text-muted">
                {title.length}/{TITLE_MAX}
              </span>
            </div>
            <input
              id="title"
              type="text"
              value={title}
              maxLength={TITLE_MAX}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="FitFo just got better ⚡"
              className="mt-2 w-full rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text-primary outline-none focus:border-primary/50"
            />
          </div>

          <div>
            <div className="flex items-baseline justify-between">
              <label
                htmlFor="body"
                className="block text-sm font-semibold text-text-primary"
              >
                Message
              </label>
              <span className="text-xs text-text-muted">
                {body.length}/{BODY_MAX}
              </span>
            </div>
            <textarea
              id="body"
              value={body}
              maxLength={BODY_MAX}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Open the app to see what's new."
              rows={4}
              className="mt-2 w-full resize-none rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text-primary outline-none focus:border-primary/50"
            />
          </div>

          <div>
            <label
              htmlFor="deepLink"
              className="block text-sm font-semibold text-text-primary"
            >
              Deep link <span className="font-normal text-text-muted">(optional)</span>
            </label>
            <input
              id="deepLink"
              type="text"
              value={deepLink}
              onChange={(e) => setDeepLink(e.target.value)}
              placeholder="fitfo://workouts"
              className="mt-2 w-full rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text-primary outline-none focus:border-primary/50"
            />
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => submit(true)}
              className="rounded-full border border-border-soft bg-surface-muted px-5 py-2.5 text-sm font-semibold text-text-primary transition-colors hover:border-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? "Working…" : "Preview audience"}
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? "Working…" : "Send now"}
            </button>
          </div>
        </form>

        {error ? (
          <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
            {error}
          </div>
        ) : null}

        {result ? (
          <div
            className={`mt-4 rounded-xl border px-4 py-4 text-sm ${
              result.dry_run
                ? "border-border bg-surface-muted/60 text-text-secondary"
                : "border-primary/30 bg-primary/10 text-text-primary"
            }`}
          >
            <p className="font-semibold text-text-primary">
              {result.dry_run
                ? "Preview — nothing was sent"
                : "Queued ✓ — sending in the background"}
            </p>
            <ul className="mt-2 space-y-1">
              <li>Audience: {segmentLabel}</li>
              <li>
                {result.dry_run ? "Would deliver to" : "Sending to"}:{" "}
                <strong>{result.candidates.toLocaleString()}</strong> users
              </li>
              {!result.dry_run ? (
                <li className="text-text-muted">
                  Delivery runs server-side; check API logs for completion. Log
                  kind: {result.kind}
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}
      </section>

      <TwoOnOnePresaleBlast />
    </main>
  );
}
