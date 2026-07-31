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

interface SseFrame {
  event: string;
  data: string;
}

const GENERIC_ERROR = "Couldn't load the summary. Please try again.";

const summaryCache = new Map<string, string>();

class SummaryStreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SummaryStreamError";
  }
}

function parseSseFrames(buffer: string): {
  frames: string[];
  rest: string;
} {
  const frames: string[] = [];
  let rest = buffer;

  for (; ;) {
    const boundary = /\r?\n\r?\n/.exec(rest);

    if (!boundary || boundary.index === undefined) {
      break;
    }

    frames.push(rest.slice(0, boundary.index));
    rest = rest.slice(boundary.index + boundary[0].length);
  }

  return { frames, rest };
}

function readSseFrame(rawFrame: string): SseFrame | null {
  let event = "message";
  const dataLines: string[] = [];

  for (const line of rawFrame.split(/\r?\n/)) {
    // SSE comments/heartbeats.
    if (!line || line.startsWith(":")) {
      continue;
    }

    if (line.startsWith("event:")) {
      event = line.slice("event:".length).trim();
      continue;
    }

    if (line.startsWith("data:")) {
      let value = line.slice("data:".length);

      // SSE permits one optional space after the colon.
      if (value.startsWith(" ")) {
        value = value.slice(1);
      }

      dataLines.push(value);
    }
  }

  if (dataLines.length === 0) {
    return null;
  }

  return {
    event,
    data: dataLines.join("\n"),
  };
}

function userFacingError(detail: unknown): string {
  if (typeof detail !== "string") {
    return GENERIC_ERROR;
  }

  switch (detail) {
    case "client_not_found":
      return "This client could not be found.";

    case "service_unavailable":
      return "The summary service is temporarily unavailable.";

    case "summary_generation_failed":
    case "upstream_error":
    case "upstream_unreachable":
    case "upstream_timeout":
      return GENERIC_ERROR;

    default:
      // Do not expose internal backend/OpenAI errors to the coach.
      return GENERIC_ERROR;
  }
}

async function readHttpError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown };
    return userFacingError(body.detail);
  } catch {
    return GENERIC_ERROR;
  }
}

export function ClientSummaryPanel({
  isOpen,
  onClose,
  clientId,
}: ClientSummaryPanelProps) {
  const [status, setStatus] = useState<SummaryStatus>("idle");
  const [text, setText] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const runFetch = useCallback(async (id: string) => {
    abortRef.current?.abort();

    const controller = new AbortController();
    abortRef.current = controller;

    const isCurrentRequest = () =>
      abortRef.current === controller && !controller.signal.aborted;

    setStatus("loading");
    setErrorMessage(null);
    setText("");

    let fullText = "";
    let receivedDone = false;

    try {
      const response = await fetch(
        `/api/coaching/precall-summary?client_id=${encodeURIComponent(id)}`,
        {
          method: "GET",
          signal: controller.signal,
          cache: "no-store",
          headers: {
            Accept: "text/event-stream",
          },
        },
      );

      if (!response.ok || !response.body) {
        throw new SummaryStreamError(await readHttpError(response));
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      try {
        while (!receivedDone) {
          const { value, done } = await reader.read();

          if (done) {
            buffer += decoder.decode();
          } else {
            buffer += decoder.decode(value, { stream: true });
          }

          const parsed = parseSseFrames(buffer);
          const frames = parsed.frames;
          buffer = parsed.rest;

          // Handle a final frame even if the connection closes without
          // a trailing blank line.
          if (done && buffer.trim()) {
            frames.push(buffer);
            buffer = "";
          }

          let appendedText = "";

          for (const rawFrame of frames) {
            const frame = readSseFrame(rawFrame);

            if (!frame) {
              continue;
            }

            if (frame.event === "chunk") {
              try {
                const payload = JSON.parse(frame.data) as {
                  text?: unknown;
                };

                if (typeof payload.text === "string") {
                  appendedText += payload.text;
                }
              } catch {
                // Ignore malformed individual chunks without terminating
                // an otherwise healthy stream.
              }

              continue;
            }

            if (frame.event === "error") {
              let detail: unknown;

              try {
                detail = (JSON.parse(frame.data) as { detail?: unknown }).detail;
              } catch {
                detail = null;
              }

              throw new SummaryStreamError(userFacingError(detail));
            }

            if (frame.event === "done") {
              receivedDone = true;
              break;
            }
          }

          if (appendedText) {
            fullText += appendedText;

            // One React update per network read instead of one per model token.
            if (isCurrentRequest()) {
              setText(fullText);
              setStatus("streaming");
            }
          }

          if (done) {
            break;
          }
        }
      } finally {
        if (!receivedDone) {
          await reader.cancel().catch(() => undefined);
        }

        reader.releaseLock();
      }

      if (!receivedDone) {
        throw new SummaryStreamError(
          "The summary stream ended before it completed.",
        );
      }

      if (!fullText.trim()) {
        throw new SummaryStreamError(GENERIC_ERROR);
      }

      summaryCache.set(id, fullText);

      if (isCurrentRequest()) {
        setText(fullText);
        setStatus("done");
      }
    } catch (error) {
      if (controller.signal.aborted || abortRef.current !== controller) {
        return;
      }

      setStatus("error");
      setErrorMessage(
        error instanceof SummaryStreamError
          ? error.message
          : GENERIC_ERROR,
      );
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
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

    // Deferring one event-loop tick prevents React Strict Mode's temporary
    // mount/cleanup cycle in development from starting two API generations.
    const startTimer = window.setTimeout(() => {
      void runFetch(clientId);
    }, 0);

    return () => {
      window.clearTimeout(startTimer);
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [isOpen, clientId, runFetch]);

  return (
    <>
      <div
        className={`fixed inset-0 z-40 bg-black/40 transition-opacity duration-300 ${isOpen ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="AI Summary for Client"
        className={`fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l shadow-2xl transition-transform duration-300 sm:w-[480px] lg:w-[30vw] lg:min-w-[420px] ${isOpen ? "translate-x-0" : "translate-x-full"
          }`}
        style={{
          borderColor: DASHBOARD.border,
          background: DASHBOARD.card,
        }}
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
              <div
                className="h-3 w-4/5 animate-pulse rounded"
                style={{ background: DASHBOARD.elevated }}
              />
              <div
                className="h-3 w-full animate-pulse rounded"
                style={{ background: DASHBOARD.elevated }}
              />
              <div
                className="h-3 w-3/5 animate-pulse rounded"
                style={{ background: DASHBOARD.elevated }}
              />
            </div>
          )}

          {(status === "streaming" || status === "done") && (
            <p
              className="whitespace-pre-wrap text-[13.5px] leading-relaxed"
              style={{ color: DASHBOARD.text }}
              aria-live="polite"
            >
              {text}
              {status === "streaming" && (
                <span className="animate-pulse">▍</span>
              )}
            </p>
          )}

          {status === "error" && (
            <div className="space-y-3">
              <p
                className="text-[13px]"
                style={{ color: DASHBOARD.textSecondary }}
              >
                {errorMessage ?? GENERIC_ERROR}
              </p>

              <button
                type="button"
                onClick={() => {
                  if (clientId) {
                    void runFetch(clientId);
                  }
                }}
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