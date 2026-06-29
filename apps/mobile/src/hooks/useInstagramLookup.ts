import { useEffect, useState } from "react";

import { lookupInstagramProfile } from "../lib/api";
import {
  INSTAGRAM_HANDLE_RE,
  normalizeInstagramInput,
  type InstagramLookupResponse,
} from "../lib/instagramLookup";

export function useInstagramLookup(
  accessToken: string | null | undefined,
  rawInput: string,
  debounceMs = 500,
) {
  const [preview, setPreview] = useState<InstagramLookupResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const cleanHandle = normalizeInstagramInput(rawInput);
  const formatValid = INSTAGRAM_HANDLE_RE.test(cleanHandle);

  useEffect(() => {
    if (!cleanHandle || !formatValid) {
      setPreview(null);
      setLoading(false);
      return;
    }
    if (!accessToken) {
      return;
    }

    let cancelled = false;
    const timeout = setTimeout(() => {
      void (async () => {
        setLoading(true);
        try {
          const result = await lookupInstagramProfile(accessToken, cleanHandle);
          if (!cancelled) {
            setPreview(result);
          }
        } catch {
          if (!cancelled) {
            setPreview({
              status: "unavailable",
              username: cleanHandle,
              reason: "lookup_failed",
            });
          }
        } finally {
          if (!cancelled) {
            setLoading(false);
          }
        }
      })();
    }, debounceMs);

    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [accessToken, cleanHandle, debounceMs, formatValid]);

  return {
    cleanHandle,
    formatValid,
    preview,
    loading,
  };
}
