"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { TwoOnOnePresaleBlast } from "@/components/admin/TwoOnOnePresaleBlast";
import { SITE_LOGO_SRC } from "@/lib/siteUrls";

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
      <header className="shrink-0 flex flex-col gap-4 border-b border-border-soft pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border-soft bg-surface-muted">
            <Image src={SITE_LOGO_SRC} alt="" width={26} height={26} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">
                Internal
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-400">
                Sends are final
              </span>
            </div>
            <h1
              className="mt-1 text-2xl font-bold tracking-tight text-text-primary sm:text-[28px]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Push notifications
            </h1>
            <p className="mt-1 max-w-xl text-sm text-text-secondary">
              Pick a segment, write a message, and preview the audience before
              sending.
            </p>
          </div>
        </div>
        <nav className="flex items-center gap-1 self-start rounded-full border border-border-soft bg-surface-muted p-1 sm:self-center">
          <Link
            href="/admin/users"
            className="rounded-full px-3.5 py-1.5 text-sm font-medium text-text-secondary transition-colors hover:bg-surface hover:text-text-primary"
          >
            Users
          </Link>
          <Link
            href="/admin/dashboard"
            className="rounded-full px-3.5 py-1.5 text-sm font-medium text-text-secondary transition-colors hover:bg-surface hover:text-text-primary"
          >
            Dashboard
          </Link>
        </nav>
      </header>

      <form
        className="mt-6 flex min-h-0 flex-1 flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit(false);
        }}
      >
        <div className="shrink-0">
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

        <div className="shrink-0">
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

        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-baseline justify-between">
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
            className="mt-2 min-h-32 w-full flex-1 resize-none rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text-primary outline-none focus:border-primary/50"
          />
        </div>

        <div className="shrink-0">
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

        <div className="mt-auto shrink-0 flex flex-wrap gap-3 pt-2">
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
        <div className="mt-4 shrink-0 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          {error}
        </div>
      ) : null}

      {result ? (
        <div
          className={`mt-4 shrink-0 rounded-xl border px-4 py-4 text-sm ${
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

      <TwoOnOnePresaleBlast />
    </main>
  );
}
