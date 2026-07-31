"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

import { DASHBOARD } from "./dashboardTheme";

export interface ClientSummaryPanelProps {
  isOpen: boolean;
  onClose: () => void;
  clientId: string | null;
}

type SummaryStatus = "idle" | "loading" | "streaming" | "done" | "error";

function parseSseFrames(buffer: string): { frames: string[]; rest: string } {
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  return { frames: parts, rest };
}

function readSseFrame(frame: string): { event: string; data: string } | null {
  let event = "message";
  const dataLines: string[] = [];
  for (const line of frame.split("\n")) {
    if (line.startsWith("event:")) event = line.slice("event:".length).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice("data:".length).trim());
  }
  if (!dataLines.length) return null;
  return { event, data: dataLines.join("\n") };
}

const GENERIC_ERROR = "Couldn't load the summary. Please try again.";

// In-memory only — cleared on full page reload. Deliberately not persisted
// (no localStorage, no backend) so a completed summary doesn't outlive the
// browser tab, while still avoiding a re-fetch/re-stream if the coach closes
// and reopens the panel for the same client in this session.
const summaryCache = new Map<string, string>();

export function ClientSummaryPanel({ isOpen, onClose, clientId }: ClientSummaryPanelProps) {
  const [status, setStatus] = useState<SummaryStatus>("idle");
  const [text, setText] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const runFetch = useCallback((id: string) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStatus("loading");
    setErrorMessage(null);
    setText("");
    let fullText = "";

    (async () => {
      try {
        const response = await fetch(
          `/api/coaching/precall-summary?client_id=${encodeURIComponent(id)}`,
          { signal: controller.signal },
        );
        if (!response.ok || !response.body) {
          setStatus("error");
          setErrorMessage(GENERIC_ERROR);
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const { frames, rest } = parseSseFrames(buffer);
          buffer = rest;

          for (const rawFrame of frames) {
            const frame = readSseFrame(rawFrame);
            if (!frame) continue;

            if (frame.event === "chunk") {
              try {
                const { text: token } = JSON.parse(frame.data) as { text: string };
                fullText += token;
                setStatus("streaming");
                setText((prev) => prev + token);
              } catch {
                // ignore malformed chunk
              }
            } else if (frame.event === "error") {
              let detail = "Something went wrong generating the summary.";
              try {
                detail = (JSON.parse(frame.data) as { detail?: string }).detail || detail;
              } catch {
                // keep default detail
              }
              setStatus("error");
              setErrorMessage(detail);
              return;
            } else if (frame.event === "done") {
              setStatus("done");
              if (fullText.trim()) summaryCache.set(id, fullText);
            }
          }
        }
      } catch {
        if (controller.signal.aborted) return;
        setStatus("error");
        setErrorMessage(GENERIC_ERROR);
      }
    })();
  }, []);

  useEffect(() => {
    if (!isOpen || !clientId) {
      abortRef.current?.abort();
      abortRef.current = null;
      setStatus("idle");
      setText("");
      setErrorMessage(null);
      return;
    }

    const cached = summaryCache.get(clientId);
    if (cached !== undefined) {
      setErrorMessage(null);
      setText(cached);
      setStatus("done");
      return;
    }

    runFetch(clientId);

    return () => {
      abortRef.current?.abort();
    };
  }, [isOpen, clientId, runFetch]);

  return (
    <>
      <div
        className={`fixed inset-0 z-40 bg-black/40 transition-opacity duration-300 ${
          isOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AI Summary for Client"
        className={`fixed inset-y-0 right-0 z-50 flex w-[30vw] flex-col border-l shadow-2xl transition-transform duration-300 ${
          isOpen ? "translate-x-0" : "translate-x-full"
        }`}
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: DASHBOARD.borderSubtle }}
        >
          <h3 className="text-[15px] font-extrabold text-[#f5f5f4]">
            AI Summary for Client
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/70"
            style={{
              borderColor: DASHBOARD.borderStrong,
              background: DASHBOARD.elevated,
              color: DASHBOARD.text,
            }}
          >
            <X size={15} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {status === "loading" && (
            <div className="space-y-2.5" aria-live="polite">
              <div className="h-3 w-4/5 animate-pulse rounded" style={{ background: DASHBOARD.elevated }} />
              <div className="h-3 w-full animate-pulse rounded" style={{ background: DASHBOARD.elevated }} />
              <div className="h-3 w-3/5 animate-pulse rounded" style={{ background: DASHBOARD.elevated }} />
            </div>
          )}

          {(status === "streaming" || status === "done") && (
            <p
              className="whitespace-pre-wrap text-[13.5px] leading-relaxed"
              style={{ color: DASHBOARD.text }}
              aria-live="polite"
            >
              {text}
              {status === "streaming" && <span className="animate-pulse">▍</span>}
            </p>
          )}

          {status === "error" && (
            <div className="space-y-3">
              <p className="text-[13px]" style={{ color: DASHBOARD.textSecondary }}>
                {errorMessage ?? "Something went wrong."}
              </p>
              <button
                type="button"
                onClick={() => clientId && runFetch(clientId)}
                className="rounded-lg border px-3 py-2 text-[12px] font-extrabold transition hover:bg-white/[0.08]"
                style={{
                  borderColor: DASHBOARD.borderStrong,
                  background: DASHBOARD.elevated,
                  color: DASHBOARD.text,
                }}
              >
                Retry
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
