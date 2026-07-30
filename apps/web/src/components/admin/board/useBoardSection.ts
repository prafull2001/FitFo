"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * One fetch hook for every board section.
 *
 * All board data comes from `/api/admin/board/<slug>` (a catch-all proxy onto
 * the FastAPI `/admin/board/*` endpoints), so sections never hand-roll fetch
 * logic, error copy, or the abort dance. `reload` is stable and safe to wire
 * straight into a Retry button.
 */
export function useBoardSection<T>(
  slug: string,
  params?: Record<string, string | number | undefined>,
): {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  // Serialised so a fresh-but-equal params object doesn't refetch forever.
  const query = new URLSearchParams(
    Object.entries(params ?? {})
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => [k, String(v)]),
  ).toString();

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const res = await fetch(`/api/admin/board/${slug}${query ? `?${query}` : ""}`, {
          credentials: "include",
          signal: controller.signal,
          cache: "no-store",
        });
        if (!res.ok) {
          const detail = await res.text().catch(() => "");
          let message = `Request failed (${res.status})`;
          try {
            const parsed = JSON.parse(detail) as { detail?: string };
            if (parsed?.detail) message = parsed.detail;
          } catch {
            if (detail && detail.length < 200) message = detail;
          }
          throw new Error(message);
        }
        const payload = (await res.json()) as T;
        if (!controller.signal.aborted) setData(payload);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : `Could not load ${slug}.`);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [slug, query, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { data, loading, error, reload };
}

/** Shared window selector state, so every section reads the same period. */
export const BOARD_WINDOWS = [7, 30, 90, 180, 365] as const;
export type BoardWindow = (typeof BOARD_WINDOWS)[number];
