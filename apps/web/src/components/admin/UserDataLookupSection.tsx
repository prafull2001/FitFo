"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Loader2, Search } from "lucide-react";

import { UserDataOverloadPanel } from "@/components/admin/UserDataOverloadPanel";

const USERS_API = "/api/admin/users";

interface UserSearchRow {
  id: string;
  username: string | null;
  full_name: string | null;
  email: string | null;
  phone: string | null;
}

interface UserSearchResponse {
  users: Array<{
    profile: {
      id: string;
      username: string | null;
      full_name: string | null;
      email: string | null;
      phone: string | null;
    };
  }>;
}

function mapSearchRows(payload: UserSearchResponse): UserSearchRow[] {
  return (payload.users ?? []).map((row) => ({
    id: row.profile.id,
    username: row.profile.username,
    full_name: row.profile.full_name,
    email: row.profile.email,
    phone: row.profile.phone,
  }));
}

export function UserDataLookupSection({
  initialQuery = "",
  initialUserId = "",
}: {
  initialQuery?: string;
  initialUserId?: string;
}) {
  const [query, setQuery] = useState(initialQuery || initialUserId);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(
    initialUserId.trim() || null,
  );
  const [results, setResults] = useState<UserSearchRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedUser = useMemo(
    () => results.find((row) => row.id === selectedUserId) ?? null,
    [results, selectedUserId],
  );

  const runSearch = useCallback(async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setResults([]);
      setSelectedUserId(null);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ search: trimmed, limit: "12" });
      const res = await fetch(`${USERS_API}?${params.toString()}`, {
        credentials: "include",
      });
      if (!res.ok) {
        throw new Error(`Search failed (${res.status})`);
      }
      const payload = (await res.json()) as UserSearchResponse;
      const rows = mapSearchRows(payload);
      setResults(rows);
      setSelectedUserId((current) => {
        if (rows.length === 1) {
          return rows[0].id;
        }
        if (current && rows.some((row) => row.id === current)) {
          return current;
        }
        return rows[0]?.id ?? null;
      });
    } catch (searchError) {
      setResults([]);
      setSelectedUserId(null);
      setError(
        searchError instanceof Error
          ? searchError.message
          : "Could not search users.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const directUserId = initialUserId.trim();
    if (directUserId) {
      setSelectedUserId(directUserId);
      setQuery(directUserId);
      void runSearch(directUserId);
      return;
    }
    if (!initialQuery.trim()) {
      return;
    }
    setQuery(initialQuery);
    void runSearch(initialQuery);
  }, [initialQuery, initialUserId, runSearch]);

  return (
    <section
      id="data-user-dump"
      className="scroll-mt-24 space-y-5 rounded-2xl border border-border bg-surface/40 p-5 sm:p-6"
    >
      <div>
        <h2
          className="text-lg font-bold text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          User data overload
        </h2>
        <p className="mt-1 text-sm text-text-secondary">
          Full JSON dump of everything FitFo stores for a person — profiles,
          workouts, coaching, quizzes, and more. Previously lived under Users →
          Data overload.
        </p>
      </div>

      <form
        className="flex flex-col gap-3 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          void runSearch(query);
        }}
      >
        <label className="relative min-w-0 flex-1">
          <Search
            size={16}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"
          />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="User id, @username, email, or phone"
            className="w-full rounded-xl border border-border-soft bg-surface py-2.5 pl-9 pr-3 text-sm text-text-primary outline-none ring-primary/30 focus:border-primary/40 focus:ring-2"
          />
        </label>
        <button
          type="submit"
          disabled={loading || !query.trim()}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
        >
          {loading ? <Loader2 size={16} className="animate-spin" /> : null}
          Search
        </button>
      </form>

      {error ? <p className="text-sm text-red-400">{error}</p> : null}

      {results.length > 1 ? (
        <div className="flex flex-wrap gap-2">
          {results.map((row) => {
            const active = row.id === selectedUserId;
            const label =
              row.username != null
                ? `@${row.username}`
                : row.full_name || row.email || row.id.slice(0, 8);
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => setSelectedUserId(row.id)}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border-soft bg-surface text-text-secondary hover:text-text-primary"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      ) : null}

      {selectedUserId &&
      (!selectedUser || selectedUser.id === selectedUserId) ? (
        <div className="space-y-3">
          {selectedUser ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-text-secondary">
              <span>
                {selectedUser.full_name || "User"}{" "}
                {selectedUser.username ? `@${selectedUser.username}` : null}
              </span>
              <Link
                href={`/admin/users?q=${encodeURIComponent(selectedUser.username || selectedUser.id)}`}
                className="font-semibold text-primary hover:underline"
              >
                Open in Users →
              </Link>
            </div>
          ) : null}
          <UserDataOverloadPanel
            userId={selectedUserId}
            username={selectedUser?.username ?? null}
          />
        </div>
      ) : query.trim() && !loading && !error ? (
        <p className="text-sm text-text-muted">No users matched that search.</p>
      ) : null}
    </section>
  );
}
