"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, Search, UserPlus } from "lucide-react";

import {
  CoachingApiError,
  createCoachClient,
  searchFitfoProfiles,
  type ProfileSearchResult,
} from "@/lib/coachingApi";

export function AddClientModal({
  existingProfileIds,
  onClose,
  onAdded,
}: {
  existingProfileIds: Set<string>;
  onClose: () => void;
  onAdded: () => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProfileSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const t = window.setTimeout(() => {
      searchFitfoProfiles(q)
        .then((r) => {
          if (!cancelled) setResults(r.results);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [query]);

  const visibleResults = useMemo(
    () => results.filter((p) => !existingProfileIds.has(p.id)),
    [existingProfileIds, results],
  );

  const add = async (profile: ProfileSearchResult) => {
    setBusyId(profile.id);
    setError(null);
    try {
      await createCoachClient({ profile_id: profile.id });
      onAdded();
      onClose();
    } catch (e) {
      setError(
        e instanceof CoachingApiError && e.status === 409
          ? "This person is already linked to another coach."
          : e instanceof Error
            ? e.message
            : "Could not add client.",
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-client-title"
    >
      <div className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border-soft bg-bg shadow-2xl">
        <div className="border-b border-border-soft px-6 py-5">
          <h2 id="add-client-title" className="text-[18px] font-semibold text-text-primary">
            Add client
          </h2>
          <p className="mt-1 text-[13px] text-text-secondary">
            Search FitFo by name or @username to add them to your roster.
          </p>
        </div>

        <div className="border-b border-border-soft px-6 py-4">
          <div className="flex items-center gap-2 rounded-xl border border-border-soft bg-surface px-3.5 py-2.5">
            <Search size={15} className="shrink-0 text-text-muted" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name or @username"
              className="min-w-0 flex-1 bg-transparent text-[14px] text-text-primary outline-none placeholder:text-text-muted"
            />
          </div>
          {error ? <p className="mt-2 text-[13px] text-red-400">{error}</p> : null}
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-3">
          {!query.trim() ? (
            <p className="px-3 py-8 text-center text-[13px] text-text-muted">
              Start typing a name or @username.
            </p>
          ) : searching ? (
            <div className="flex items-center justify-center gap-2 py-8 text-[13px] text-text-muted">
              <Loader2 className="animate-spin" size={16} />
              Searching…
            </div>
          ) : visibleResults.length === 0 ? (
            <p className="px-3 py-8 text-center text-[13px] text-text-muted">
              {results.length > 0
                ? "Everyone in these results is already on your roster."
                : "No FitFo accounts match that search."}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {visibleResults.map((profile) => {
                const busy = busyId === profile.id;
                const label = profile.full_name || profile.username || "Unnamed";
                return (
                  <li key={profile.id}>
                    <button
                      type="button"
                      disabled={busyId != null}
                      onClick={() => void add(profile)}
                      className="flex w-full items-center gap-3 rounded-xl border border-border-soft bg-surface px-3.5 py-3 text-left transition hover:border-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-muted text-xs font-bold text-text-secondary">
                        {profile.avatar_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={profile.avatar_url}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          label.slice(0, 2).toUpperCase()
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-medium text-text-primary">
                          {label}
                        </span>
                        {profile.username ? (
                          <span className="block truncate text-[12.5px] text-text-muted">
                            @{profile.username}
                          </span>
                        ) : null}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium text-primary">
                        {busy ? <Loader2 className="animate-spin" size={14} /> : <UserPlus size={14} />}
                        Add
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="border-t border-border-soft px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-full border border-border-soft px-4 py-2.5 text-[14px] font-medium text-text-secondary hover:text-text-primary"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
