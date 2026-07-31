"use client";

/**
 * The live render of the step being edited.
 *
 * Deliberately dumb: it sends the in-progress step to the server and shows
 * back whatever `marketing_blocks.render_html` produces. Rendering blocks to
 * HTML a second time here (even "just for preview") would mean two renderers
 * that can drift, and "the preview lied" is the one bug an operator without
 * an HTML background cannot diagnose or work around.
 */

import { useEffect, useRef, useState } from "react";
import { Monitor, Smartphone } from "lucide-react";

import { marketingApi } from "./api";
import type { PreviewResult, Step } from "./types";
import { Card, EmptyState, ErrorNote, Metric, WarnNote, ghostButtonClass, useDebounced } from "./ui";

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

type Device = "desktop" | "mobile";

export function EmailPreview(props: {
  campaignId: string;
  stepId?: string;
  step: Partial<Step>;
  onError?: (message: string) => void;
}): React.JSX.Element {
  const { campaignId, stepId, step, onError } = props;
  const debouncedStep = useDebounced(step, 500);

  const [result, setResult] = useState<PreviewResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [device, setDevice] = useState<Device>("desktop");
  const [showText, setShowText] = useState(false);
  const [showLinks, setShowLinks] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeq = useRef(0);

  useEffect(() => {
    const seq = ++requestSeq.current;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    marketingApi
      .preview({
        campaign_id: campaignId,
        step_id: stepId,
        step: debouncedStep as unknown as Record<string, unknown>,
      })
      .then((data) => {
        if (seq !== requestSeq.current) return;
        setResult(data);
        setError(null);
      })
      .catch((err) => {
        if (seq !== requestSeq.current) return;
        const message = errorMessage(err, "Preview failed to load.");
        setError(message);
        onError?.(message);
      })
      .finally(() => {
        if (seq !== requestSeq.current) return;
        setLoading(false);
      });
    // No cleanup beyond the sequence guard: fetch cannot be cancelled, and a
    // stale response is simply ignored when a newer request has since landed.
  }, [campaignId, stepId, debouncedStep, onError]);

  const isEmail = result?.channel === "email";
  const isSms = result?.channel === "sms";

  return (
    <Card
      title="Live preview"
      actions={
        <div className="flex items-center gap-2">
          {loading && result ? <span className="text-[11px] text-text-muted">Updating…</span> : null}
          {isEmail ? (
            <div className="inline-flex rounded-lg border border-border p-0.5">
              <button
                type="button"
                onClick={() => setDevice("desktop")}
                aria-pressed={device === "desktop"}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                  device === "desktop" ? "bg-primary text-black" : "text-text-secondary hover:text-text-primary"
                }`}
              >
                <Monitor className="h-3.5 w-3.5" /> Desktop
              </button>
              <button
                type="button"
                onClick={() => setDevice("mobile")}
                aria-pressed={device === "mobile"}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                  device === "mobile" ? "bg-primary text-black" : "text-text-secondary hover:text-text-primary"
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" /> Mobile
              </button>
            </div>
          ) : null}
        </div>
      }
    >
      {loading && !result ? <p className="text-sm text-text-muted">Rendering preview…</p> : null}
      <ErrorNote message={error} />

      {isEmail && result?.channel === "email" ? (
        <div className="flex flex-col gap-3">
          <div className="rounded-xl border border-border-soft px-3 py-2.5">
            <p className="text-sm font-semibold text-text-primary">{result.subject || "(no subject)"}</p>
            {step.preheader ? <p className="mt-1 text-xs text-text-muted">{step.preheader}</p> : null}
          </div>

          {result.offer.summary || result.offer.code || result.offer.warning ? (
            <div className="flex flex-col gap-2 rounded-xl border border-border-soft px-3 py-2.5 text-xs">
              {result.offer.summary ? <p className="text-text-secondary">{result.offer.summary}</p> : null}
              {result.offer.code ? (
                <p className="w-fit rounded-md bg-surface-muted px-2 py-1 font-mono text-text-primary">{result.offer.code}</p>
              ) : null}
              {result.offer.warning ? <WarnNote>{result.offer.warning}</WarnNote> : null}
            </div>
          ) : null}

          <div className="flex justify-center overflow-x-auto rounded-2xl border border-border-soft bg-surface-muted/40 p-3">
            <iframe
              srcDoc={result.html}
              sandbox=""
              title="Email preview"
              style={{ width: device === "desktop" ? 600 : 375, height: 640 }}
              className="max-w-full rounded-lg border border-border-soft bg-white"
            />
          </div>

          <div>
            <button type="button" onClick={() => setShowText((s) => !s)} className={ghostButtonClass}>
              {showText ? "Hide" : "Show"} plain text version
            </button>
            {showText ? (
              <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg border border-border-soft bg-surface-muted/40 p-3 text-xs text-text-secondary">
                {result.text || "(empty)"}
              </pre>
            ) : null}
          </div>

          <div>
            <button type="button" onClick={() => setShowLinks((s) => !s)} className={ghostButtonClass}>
              {showLinks ? "Hide" : "Show"} links ({result.links.length})
            </button>
            {showLinks ? (
              result.links.length > 0 ? (
                <ul className="mt-2 flex flex-col gap-1">
                  {result.links.map((link) => (
                    <li
                      key={link}
                      className="truncate rounded-lg border border-border-soft px-2.5 py-1.5 font-mono text-[11px] text-text-secondary"
                    >
                      {link}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-xs text-text-muted">No links in this message.</p>
              )
            ) : null}
          </div>
        </div>
      ) : null}

      {isSms && result?.channel === "sms" ? (
        <div className="flex flex-col gap-3">
          <div className="flex justify-center py-2">
            <div className="max-w-[280px] rounded-2xl rounded-bl-sm bg-[#2c2c2e] px-4 py-2.5 text-sm leading-relaxed text-white shadow-lg">
              {result.body || "(empty message)"}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Metric label="Characters" value={result.message.characters} />
            <Metric label="Encoding" value={result.message.encoding} />
            <Metric label="Segments" value={result.message.segments} />
            <Metric label="Until next segment" value={result.message.chars_until_next_segment} />
          </div>
          {result.message.non_gsm_characters.length > 0 ? (
            <WarnNote>
              Non-GSM characters: {result.message.non_gsm_characters.join(" ")} — one unicode character cuts the
              per-segment budget from 160 to 70 and roughly doubles cost.
            </WarnNote>
          ) : null}
        </div>
      ) : null}

      {!loading && !result && !error ? (
        <EmptyState title="Nothing to preview yet" hint="Add some content and the live render will appear here." />
      ) : null}
    </Card>
  );
}
