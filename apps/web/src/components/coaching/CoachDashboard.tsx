"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Camera,
  Dumbbell,
  Flag,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  UserRound,
  Users,
  X,
} from "lucide-react";

import {
  CoachingApiError,
  clearCoachToken,
  coachLogin,
  fetchClientDeepDive,
  fetchCoachOnboarding,
  fetchCohort,
  getCoachToken,
  linkClientProfile,
  searchFitfoProfiles,
  unlinkClientProfile,
  updateCoachPassword,
  updateCoachProfile,
  uploadCoachAvatar,
  type ClientDeepDive,
  type CoachOnboarding as CoachOnboardingData,
  type CoachProfile,
  type CohortClient,
  type ProfileSearchResult,
  type CohortOverview,
} from "@/lib/coachingApi";
import { ProgramsPanel } from "./ProgramsPanel";
import { CoachOnboarding } from "./CoachOnboarding";

type View = "overview" | "clients" | "programs" | "settings";

function clientLabel(c: { preferred_name?: string | null; name?: string | null }): string {
  return c.preferred_name || c.name || "Unnamed";
}

function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const mins = Math.floor((Date.now() - t) / 60000);
  if (mins < 60) return `${Math.max(0, mins)}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function adherencePct(c: CohortClient): string {
  const v = c.adherence?.workout_adherence_pct;
  return v == null ? "—" : `${Math.round(v)}%`;
}

const str = (v: unknown): string => (v == null ? "—" : String(v));

function coachField(v: unknown): string {
  if (v == null) return "";
  const s = String(v);
  return s === "—" ? "" : s;
}

export function CoachDashboard() {
  const [authed, setAuthed] = useState(false);
  const [overview, setOverview] = useState<CohortOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [selected, setSelected] = useState<CohortClient | null>(null);
  const [view, setView] = useState<View>("overview");
  const [search, setSearch] = useState("");
  const [navOpen, setNavOpen] = useState(false);
  const [justOnboarded, setJustOnboarded] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchCohort();
      setOverview(data);
      setAuthed(true);
    } catch (e) {
      if (e instanceof CoachingApiError && e.status === 401) {
        clearCoachToken();
        setAuthed(false);
      } else {
        setError(e instanceof Error ? e.message : "Failed to load dashboard.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (getCoachToken()) void load();
  }, [load]);

  const submitLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password || signingIn) return;
    setSigningIn(true);
    setError(null);
    try {
      await coachLogin(email.trim(), password);
      setPassword("");
      await load();
    } catch (err) {
      setError(
        err instanceof CoachingApiError && err.status === 401
          ? "Wrong email or password."
          : err instanceof Error
            ? err.message
            : "Sign in failed.",
      );
    } finally {
      setSigningIn(false);
    }
  };

  const signOut = () => {
    clearCoachToken();
    setAuthed(false);
    setOverview(null);
    setSelected(null);
  };

  const filteredClients = useMemo(() => {
    const list = overview?.clients ?? [];
    if (!search.trim()) return list;
    const q = search.trim().toLowerCase();
    return list.filter((c) =>
      `${clientLabel(c)} ${c.email ?? ""}`.toLowerCase().includes(q),
    );
  }, [overview?.clients, search]);

  // ── Email + password gate ──────────────────────────────────────────────
  if (!authed) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center px-6 py-10">
        <form
          onSubmit={submitLogin}
          className="w-full max-w-sm rounded-2xl border border-border-soft bg-surface p-7 shadow-2xl shadow-black/40"
        >
          <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
            Fitfo coaching
          </p>
          <h1
            className="mt-2 text-[26px] font-bold tracking-[-0.5px] text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Coach sign in
          </h1>
          <p className="mt-2 text-sm text-text-secondary">
            Sign in with your coach email and password.
          </p>

          <label className="mt-5 block text-xs font-medium text-text-secondary">
            Email
            <input
              type="email"
              autoFocus
              autoComplete="email"
              value={email}
              onChange={(ev) => setEmail(ev.target.value)}
              placeholder="you@example.com"
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
            />
          </label>

          <label className="mt-3 block text-xs font-medium text-text-secondary">
            Password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(ev) => setPassword(ev.target.value)}
              placeholder="••••••••"
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
            />
          </label>

          {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}
          <button
            type="submit"
            disabled={signingIn || !email.trim() || !password}
            className="mt-4 w-full rounded-xl bg-primary px-4 py-3 font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
          >
            {signingIn ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </main>
    );
  }

  // ── First-run onboarding ───────────────────────────────────────────────
  // A brand-new coach has no onboarded_at yet — walk them through the wizard
  // before the dashboard, ending in their first launched program.
  if (
    overview &&
    !justOnboarded &&
    (overview.coach as { onboarded_at?: string | null }).onboarded_at == null
  ) {
    return (
      <main className="flex flex-1 flex-col bg-bg text-text-primary">
        <CoachOnboarding
          coach={
            overview.coach as {
              id: string;
              name?: string | null;
              brand_name?: string | null;
              handle?: string | null;
              photo_url?: string | null;
              pitch?: string | null;
            }
          }
          onComplete={() => {
            setJustOnboarded(true);
            setView("programs");
            void load();
          }}
        />
      </main>
    );
  }

  const coach = overview?.coach;
  const coachName = (coach?.brand_name as string) || (coach?.name as string) || "Coach";
  const stats = overview?.stats;

  const navItems: { key: View; label: string; icon: typeof Users; count?: number }[] = [
    { key: "overview", label: "Overview", icon: LayoutDashboard },
    { key: "clients", label: "Clients", icon: Users, count: overview?.clients.length },
    { key: "programs", label: "Programs", icon: Dumbbell },
    { key: "settings", label: "Profile", icon: UserRound },
  ];

  const navLabels: Record<View, string> = {
    overview: "Overview",
    clients: "Clients",
    programs: "Programs",
    settings: "Profile",
  };

  const Sidebar = (
    <div className="flex h-full w-64 flex-col border-r border-border-soft bg-surface">
      <div className="flex items-center justify-between px-5 py-5">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
            Fitfo coaching
          </p>
          <p
            className="mt-2 truncate text-[26px] font-bold leading-tight tracking-[-0.5px] text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {coachName}
          </p>
        </div>
        <button
          onClick={() => setNavOpen(false)}
          className="rounded-md p-1 text-text-muted hover:text-text-primary md:hidden"
          aria-label="Close menu"
        >
          <X size={18} />
        </button>
      </div>

      <nav className="flex-1 space-y-1 px-3">
        {navItems.map((item) => {
          const active = view === item.key;
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              onClick={() => {
                setView(item.key);
                setNavOpen(false);
              }}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                active
                  ? "bg-primary-soft text-primary-soft-text"
                  : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
              }`}
            >
              <Icon size={18} className={active ? "text-primary" : ""} />
              <span className="flex-1 text-left">{item.label}</span>
              {item.count != null && item.count > 0 ? (
                <span
                  className={`rounded-full px-2 py-0.5 text-xs ${
                    active ? "bg-primary/20 text-primary" : "bg-surface-muted text-text-muted"
                  }`}
                >
                  {item.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      <div className="border-t border-border-soft p-3">
        <button
          onClick={signOut}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-text-secondary transition hover:bg-surface-muted hover:text-text-primary"
        >
          <LogOut size={18} />
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 bg-bg text-text-primary">
      {/* Desktop sidebar */}
      <aside className="hidden md:block">{Sidebar}</aside>

      {/* Mobile drawer */}
      {navOpen ? (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setNavOpen(false)} />
          <div className="relative">{Sidebar}</div>
        </div>
      ) : null}

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-border-soft bg-bg/80 px-5 py-3.5 backdrop-blur sm:px-8">
          <button
            onClick={() => setNavOpen(true)}
            className="rounded-md p-1.5 text-text-secondary hover:text-text-primary md:hidden"
            aria-label="Open menu"
          >
            <Menu size={20} />
          </button>
          <h1
            className="text-lg font-bold text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {navLabels[view]}
          </h1>
          {view === "clients" ? (
            <div className="ml-auto flex items-center gap-2 rounded-lg border border-border-soft bg-surface px-3 py-1.5">
              <Search size={15} className="text-text-muted" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search clients"
                className="w-40 bg-transparent text-sm text-text-primary outline-none placeholder:text-text-muted sm:w-56"
              />
            </div>
          ) : null}
        </header>

        <main className="flex-1 px-5 py-7 sm:px-8">
          <div className="mx-auto max-w-6xl">
            {loading && !overview ? (
              <p className="text-text-muted">Loading cohort…</p>
            ) : error ? (
              <p className="text-red-400">{error}</p>
            ) : !overview ? null : view === "overview" ? (
              <OverviewView overview={overview} stats={stats} onPick={setSelected} />
            ) : view === "clients" ? (
              <ClientsTable clients={filteredClients} onPick={setSelected} />
            ) : view === "programs" ? (
              <ProgramsPanel clients={overview.clients} />
            ) : (
              <CoachSettingsPanel
                coach={overview.coach}
                clientCount={overview.clients.length}
                activeCount={stats?.active_clients ?? 0}
                onSaved={(updated) =>
                  setOverview((prev) =>
                    prev
                      ? {
                          ...prev,
                          coach: {
                            ...prev.coach,
                            ...updated,
                          } as CohortOverview["coach"],
                        }
                      : prev,
                  )
                }
              />
            )}
          </div>
        </main>
      </div>

      {selected ? (
        <ClientDrawer client={selected} onClose={() => setSelected(null)} />
      ) : null}
    </div>
  );
}

function OverviewView({
  overview,
  stats,
  onPick,
}: {
  overview: CohortOverview;
  stats: CohortOverview["stats"] | undefined;
  onPick: (c: CohortClient) => void;
}) {
  const needsAttention = overview.clients
    .filter((c) => c.review_flags.length > 0 || (!c.hit_yesterday && c.workouts_this_week === 0))
    .slice(0, 6);

  return (
    <div className="space-y-7">
      <section className="grid grid-cols-3 gap-3">
        <StatTile label="Active clients" value={stats?.active_clients ?? 0} />
        <StatTile label="Hit yesterday" value={stats?.hit_yesterday ?? 0} />
        <StatTile label="Total clients" value={overview.clients.length} />
      </section>

      <section>
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-text-primary">
          <Flag size={15} className="text-primary" /> Needs attention
        </h2>
        {needsAttention.length === 0 ? (
          <div className="rounded-2xl border border-border-soft bg-surface px-5 py-8 text-center text-text-muted">
            Everyone&apos;s on track. 🎯
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {needsAttention.map((c) => (
              <button
                key={c.id}
                onClick={() => onPick(c)}
                className="flex items-center justify-between rounded-2xl border border-border-soft bg-surface px-4 py-3 text-left transition hover:bg-surface-muted"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-text-primary">{clientLabel(c)}</p>
                  <p className="truncate text-xs text-text-muted">
                    last active {relativeTime(c.last_activity_at)}
                  </p>
                </div>
                {c.review_flags.length > 0 ? (
                  <span className="ml-3 shrink-0 rounded-full bg-primary-soft px-2 py-0.5 text-xs text-primary-soft-text">
                    {c.review_flags.length} flag{c.review_flags.length > 1 ? "s" : ""}
                  </span>
                ) : (
                  <span className="ml-3 shrink-0 text-xs text-text-muted">inactive</span>
                )}
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ClientsTable({
  clients,
  onPick,
}: {
  clients: CohortClient[];
  onPick: (c: CohortClient) => void;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-border-soft bg-surface">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-text-muted">
            <tr className="border-b border-border-soft">
              <th className="px-5 py-3 font-medium">Client</th>
              <th className="px-5 py-3 font-medium">Tier</th>
              <th className="px-5 py-3 font-medium">Status</th>
              <th className="px-5 py-3 font-medium">Last active</th>
              <th className="px-5 py-3 font-medium">Workouts/wk</th>
              <th className="px-5 py-3 font-medium">Adherence</th>
              <th className="px-5 py-3 font-medium">Flags</th>
            </tr>
          </thead>
          <tbody>
            {clients.map((c) => (
              <tr
                key={c.id}
                onClick={() => onPick(c)}
                className="cursor-pointer border-b border-border-soft/60 transition last:border-0 hover:bg-surface-muted"
              >
                <td className="px-5 py-3">
                  <span className="font-medium text-text-primary">{clientLabel(c)}</span>
                  {c.hit_yesterday ? (
                    <span className="ml-2 text-xs text-primary">● active</span>
                  ) : null}
                </td>
                <td className="px-5 py-3 text-text-secondary">{c.tier ?? "—"}</td>
                <td className="px-5 py-3 text-text-secondary">{c.status ?? "—"}</td>
                <td className="px-5 py-3 text-text-secondary">
                  {relativeTime(c.last_activity_at)}
                </td>
                <td className="px-5 py-3 text-text-secondary">{c.workouts_this_week}</td>
                <td className="px-5 py-3 text-text-secondary">{adherencePct(c)}</td>
                <td className="px-5 py-3">
                  {c.review_flags.length ? (
                    <span className="rounded-full bg-primary-soft px-2 py-0.5 text-xs text-primary-soft-text">
                      {c.review_flags.length}
                    </span>
                  ) : (
                    <span className="text-text-muted">—</span>
                  )}
                </td>
              </tr>
            ))}
            {clients.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-5 py-12 text-center text-text-muted">
                  No clients found.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function StatTile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-border-soft bg-surface p-4">
      <p className="text-2xl font-bold text-text-primary">{value}</p>
      <p className="mt-0.5 text-xs font-medium text-text-muted">{label}</p>
    </div>
  );
}

function ClientDrawer({
  client,
  onClose,
}: {
  client: CohortClient;
  onClose: () => void;
}) {
  const [data, setData] = useState<ClientDeepDive | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchClientDeepDive(client.id)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load client.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client.id]);

  const latestWeight = data?.weight?.[0]?.weight_lbs;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button aria-label="Close" onClick={onClose} className="flex-1 bg-black/60" />
      <aside className="h-full w-full max-w-md overflow-y-auto border-l border-border-soft bg-surface p-6">
        <div className="flex items-start justify-between">
          <div>
            <h2
              className="text-2xl font-bold text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {clientLabel(client)}
            </h2>
            <p className="text-sm text-text-secondary">
              {client.tier ?? "—"} · {client.status ?? "—"}
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg border border-border-soft px-2.5 py-1 text-sm text-text-secondary hover:text-text-primary"
          >
            Close
          </button>
        </div>

        <div className="mt-5 grid grid-cols-3 gap-3">
          <StatTile label="Workouts/wk" value={client.workouts_this_week} />
          <StatTile
            label="Weight (lb)"
            value={latestWeight != null ? Math.round(latestWeight) : 0}
          />
          <StatTile label="Flags" value={client.review_flags.length} />
        </div>

        {loading ? (
          <p className="mt-6 text-text-muted">Loading client…</p>
        ) : error ? (
          <p className="mt-6 text-red-400">{error}</p>
        ) : data ? (
          <div className="mt-6 space-y-5">
            <DrawerSection title="FitFo app account">
              <LinkFitfoAccount
                clientId={client.id}
                initialLinked={Boolean((data.client as { profile_id?: string }).profile_id)}
              />
            </DrawerSection>

            <DrawerSection title={`Weekly check-ins (${data.weekly_check_ins.length})`}>
              {data.weekly_check_ins.slice(0, 4).map((w, i) => (
                <div
                  key={i}
                  className="rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-secondary"
                >
                  <span className="text-text-primary">
                    {str((w as { week_start?: string }).week_start)}
                  </span>{" "}
                  · workout {str((w as { adherence_workout_pct?: number }).adherence_workout_pct)}% ·
                  nutrition {str((w as { adherence_nutrition_pct?: number }).adherence_nutrition_pct)}%
                </div>
              ))}
              {data.weekly_check_ins.length === 0 ? (
                <p className="text-sm text-text-muted">No weekly check-ins.</p>
              ) : null}
            </DrawerSection>

            <DrawerSection title="Snapshot">
              <p className="text-sm text-text-secondary">
                {data.cycles.length} cycle(s) · {data.workouts.length} sessions ·{" "}
                {data.prs.length} PRs · {data.measurements.length} measurements
              </p>
            </DrawerSection>
          </div>
        ) : null}
      </aside>
    </div>
  );
}

function DrawerSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-text-primary">{title}</h3>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

function LinkFitfoAccount({
  clientId,
  initialLinked,
}: {
  clientId: string;
  initialLinked: boolean;
}) {
  const [linked, setLinked] = useState(initialLinked);
  const [linkedUsername, setLinkedUsername] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProfileSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const t = window.setTimeout(() => {
      searchFitfoProfiles(q)
        .then((r) => {
          if (!cancelled) setResults(r.results);
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [query]);

  const link = async (p: ProfileSearchResult) => {
    setBusy(true);
    setError(null);
    try {
      const res = await linkClientProfile(clientId, { profile_id: p.id });
      setLinked(true);
      setLinkedUsername(res.linked_username ?? p.username ?? null);
      setQuery("");
      setResults([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not link.");
    } finally {
      setBusy(false);
    }
  };

  const unlink = async () => {
    setBusy(true);
    setError(null);
    try {
      await unlinkClientProfile(clientId);
      setLinked(false);
      setLinkedUsername(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not unlink.");
    } finally {
      setBusy(false);
    }
  };

  if (linked) {
    return (
      <div className="flex items-center justify-between rounded-lg border border-border-soft bg-surface-muted px-3 py-2.5">
        <span className="text-sm text-text-secondary">
          Linked{linkedUsername ? ` to @${linkedUsername}` : " to a FitFo account"} — they see this
          plan in the app.
        </span>
        <button
          onClick={() => void unlink()}
          disabled={busy}
          className="ml-3 shrink-0 rounded-md border border-border-soft px-2.5 py-1 text-xs text-text-secondary hover:text-text-primary disabled:opacity-50"
        >
          Unlink
        </button>
      </div>
    );
  }

  return (
    <div>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search FitFo by name or @username"
        className="w-full rounded-lg border border-border-soft bg-surface-muted px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary"
      />
      {error ? <p className="mt-1.5 text-xs text-red-400">{error}</p> : null}
      {searching ? <p className="mt-1.5 text-xs text-text-muted">Searching…</p> : null}
      {results.length > 0 ? (
        <div className="mt-2 space-y-1">
          {results.map((p) => (
            <button
              key={p.id}
              onClick={() => void link(p)}
              disabled={busy}
              className="flex w-full items-center justify-between rounded-lg border border-border-soft px-3 py-2 text-left text-sm transition hover:border-primary/40 disabled:opacity-50"
            >
              <span>
                <span className="font-medium text-text-primary">
                  {p.full_name || p.username || "Unnamed"}
                </span>
                {p.username ? (
                  <span className="ml-2 text-xs text-text-muted">@{p.username}</span>
                ) : null}
              </span>
              <span className="text-xs text-primary">Link</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

type CoachSettingsCoach = {
  id: string;
  name?: string | null;
  brand_name?: string | null;
  handle?: string | null;
  email?: string | null;
  bio?: string | null;
  pitch?: string | null;
  photo_url?: string | null;
};

type CoachSettingsPanelProps = {
  coach: CoachSettingsCoach;
  clientCount: number;
  activeCount: number;
  onSaved: (updated: CoachProfile) => void;
};

function CoachSettingsPanel({
  coach,
  clientCount,
  activeCount,
  onSaved,
}: CoachSettingsPanelProps) {
  const [name, setName] = useState(coachField(coach.name));
  const [brandName, setBrandName] = useState(coachField(coach.brand_name));
  const [handle, setHandle] = useState(coachField(coach.handle).replace(/^@/, ""));
  const [email, setEmail] = useState(coachField(coach.email));
  const [bio, setBio] = useState(coachField(coach.bio));
  const [pitch, setPitch] = useState(coachField(coach.pitch));
  const [photoUrl, setPhotoUrl] = useState<string | null>(
    coachField(coach.photo_url) || null,
  );
  const [onboarding, setOnboarding] = useState<CoachOnboardingData | null>(null);
  const [onboardingLoading, setOnboardingLoading] = useState(true);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setOnboardingLoading(true);
    void fetchCoachOnboarding()
      .then((res) => {
        if (!cancelled) setOnboarding(res.onboarding);
      })
      .catch(() => {
        if (!cancelled) setOnboarding(null);
      })
      .finally(() => {
        if (!cancelled) setOnboardingLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [coach.id]);

  const onPickAvatar = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setAvatarBusy(true);
    setError(null);
    try {
      const updated = await uploadCoachAvatar(file);
      setPhotoUrl(updated.photo_url ?? null);
      onSaved(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload photo.");
    } finally {
      setAvatarBusy(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await updateCoachProfile({
        name: name.trim(),
        brand_name: brandName.trim() || undefined,
        handle: handle.trim() || undefined,
        email: email.trim(),
        bio: bio.trim() || undefined,
        pitch: pitch.trim() || undefined,
      });
      onSaved(updated);

      if (password) {
        if (password.length < 6) throw new Error("Password must be at least 6 characters.");
        if (password !== confirmPassword) throw new Error("Passwords do not match.");
        await updateCoachPassword(password);
        setPassword("");
        setConfirmPassword("");
      }

      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px] xl:items-start">
      {/* Editor */}
      <form onSubmit={submit} className="space-y-6">
        {/* Avatar + stats */}
        <section className="rounded-2xl border border-border-soft bg-surface p-6">
          <div className="flex items-center gap-5">
            <div className="relative">
              <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-primary-soft text-xl font-bold text-primary-soft-text">
                {photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photoUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  initialsFrom(name || brandName || "Coach")
                )}
              </div>
              <label className="absolute -bottom-1 -right-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-primary text-black shadow-lg transition hover:bg-primary-bright">
                {avatarBusy ? (
                  <span className="text-[10px] font-bold">…</span>
                ) : (
                  <Camera size={15} />
                )}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={onPickAvatar}
                  className="hidden"
                />
              </label>
            </div>
            <div className="grid flex-1 grid-cols-2 gap-3">
              <ProfileStat label="Total clients" value={clientCount} />
              <ProfileStat label="Active" value={activeCount} />
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-border-soft bg-surface p-6">
          <h2 className="text-sm font-semibold text-text-primary">Profile</h2>
          <p className="mt-1 text-sm text-text-muted">
            This is how you show up to clients in the app.
          </p>

          <label className="mt-5 block text-xs font-medium text-text-secondary">
            Display name
            <input
              value={name}
              onChange={(ev) => setName(ev.target.value)}
              required
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
            />
          </label>

          <label className="mt-3 block text-xs font-medium text-text-secondary">
            Brand name
            <input
              value={brandName}
              onChange={(ev) => setBrandName(ev.target.value)}
              placeholder="AK Coaching"
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
            />
          </label>

          <label className="mt-3 block text-xs font-medium text-text-secondary">
            Handle
            <div className="mt-1.5 flex overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
              <span className="px-3 py-3 text-text-muted">@</span>
              <input
                value={handle}
                onChange={(ev) => setHandle(ev.target.value.replace(/^@/, ""))}
                placeholder="ak-coaching"
                className="min-w-0 flex-1 bg-transparent py-3 pr-4 text-text-primary outline-none"
              />
            </div>
          </label>

          <label className="mt-3 block text-xs font-medium text-text-secondary">
            Email
            <input
              type="email"
              value={email}
              onChange={(ev) => setEmail(ev.target.value)}
              required
              autoComplete="email"
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
            />
          </label>

          <label className="mt-3 block text-xs font-medium text-text-secondary">
            Bio
            <textarea
              value={bio}
              onChange={(ev) => setBio(ev.target.value)}
              rows={4}
              placeholder="Short intro for clients…"
              className="mt-1.5 w-full resize-y rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
            />
          </label>

          <label className="mt-3 block text-xs font-medium text-text-secondary">
            One-line pitch
            <input
              value={pitch}
              onChange={(ev) => setPitch(ev.target.value)}
              maxLength={140}
              placeholder="Get strong without living in the gym."
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
            />
          </label>
        </section>

        <OnboardingDetails loading={onboardingLoading} onboarding={onboarding} />

        <section className="rounded-2xl border border-border-soft bg-surface p-6">
          <h2 className="text-sm font-semibold text-text-primary">Password</h2>
          <p className="mt-1 text-sm text-text-muted">Leave blank to keep your current password.</p>

          <label className="mt-5 block text-xs font-medium text-text-secondary">
            New password
            <input
              type="password"
              value={password}
              onChange={(ev) => setPassword(ev.target.value)}
              autoComplete="new-password"
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
            />
          </label>

          <label className="mt-3 block text-xs font-medium text-text-secondary">
            Confirm new password
            <input
              type="password"
              value={confirmPassword}
              onChange={(ev) => setConfirmPassword(ev.target.value)}
              autoComplete="new-password"
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
            />
          </label>
        </section>

        {error ? <p className="text-sm text-red-400">{error}</p> : null}
        {saved ? <p className="text-sm text-primary">Saved.</p> : null}

        <button
          type="submit"
          disabled={saving || !name.trim() || !email.trim()}
          className="rounded-xl bg-primary px-5 py-3 font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
        >
          {saving ? "Saving..." : "Save changes"}
        </button>
      </form>

      {/* Live mobile preview */}
      <div className="xl:sticky xl:top-8">
        <CoachProfilePreview
          name={name}
          brandName={brandName}
          handle={handle}
          bio={bio}
          pitch={pitch}
          photoUrl={photoUrl}
        />
      </div>
    </div>
  );
}

function ProfileStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-border-soft bg-surface-muted/50 px-3 py-2.5 text-center">
      <div className="text-xl font-bold text-text-primary">{value}</div>
      <div className="mt-0.5 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
        {label}
      </div>
    </div>
  );
}

const PLATFORM_LABELS: Record<string, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  other: "Other",
};

const OFFER_GOAL_LABELS: Record<string, string> = {
  muscle: "Build muscle",
  fat_loss: "Lose fat",
  strength: "Get stronger",
  general: "General fitness",
};

const OFFER_LEVEL_LABELS: Record<string, string> = {
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced",
};

const EXPERIENCE_LABELS: Record<string, string> = {
  new: "Just starting out",
  building: "Building it up",
  established: "Established",
  expert: "Full-time coach",
};

function onboardingValue(value: string | null | undefined): string {
  const trimmed = value?.trim();
  return trimmed || "—";
}

function onboardingList(items: string[] | null | undefined): string {
  if (!items?.length) return "—";
  return items.join(", ");
}

function formatPlatformHandles(raw: Record<string, unknown> | null | undefined): string {
  const handles = raw?.platform_handles;
  if (!handles || typeof handles !== "object" || Array.isArray(handles)) return "—";

  const lines = Object.entries(handles as Record<string, string>)
    .filter(([, handle]) => handle?.trim())
    .map(([platform, handle]) => {
      const label = PLATFORM_LABELS[platform] ?? platform;
      const value =
        platform === "other" ? handle.trim() : `@${handle.trim().replace(/^@/, "")}`;
      return `${label}: ${value}`;
    });

  return lines.length ? lines.join(" · ") : "—";
}

function formatOfferPrice(cents: number | null | undefined, isPaid: boolean | null): string {
  if (isPaid === false) return "Free";
  if (cents == null) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

function OnboardingDetails({
  loading,
  onboarding,
}: {
  loading: boolean;
  onboarding: CoachOnboardingData | null;
}) {
  if (loading) {
    return (
      <section className="rounded-2xl border border-border-soft bg-surface p-6">
        <p className="text-sm text-text-muted">Loading onboarding details…</p>
      </section>
    );
  }

  if (!onboarding) {
    return (
      <section className="rounded-2xl border border-border-soft bg-surface p-6">
        <h2 className="text-sm font-semibold text-text-primary">Onboarding</h2>
        <p className="mt-2 text-sm text-text-muted">
          No onboarding answers saved yet.
        </p>
      </section>
    );
  }

  const platforms =
    onboarding.other_platforms?.length
      ? onboarding.other_platforms
          .map((platform) => PLATFORM_LABELS[platform] ?? platform)
          .join(", ")
      : onboarding.primary_platform
        ? PLATFORM_LABELS[onboarding.primary_platform] ?? onboarding.primary_platform
        : "—";

  const offerParts = [
    onboarding.offer_goal
      ? OFFER_GOAL_LABELS[onboarding.offer_goal] ?? onboarding.offer_goal
      : null,
    onboarding.offer_level
      ? OFFER_LEVEL_LABELS[onboarding.offer_level] ?? onboarding.offer_level
      : null,
    onboarding.offer_length_weeks != null
      ? `${onboarding.offer_length_weeks} weeks`
      : null,
    onboarding.offer_days_per_week != null
      ? `${onboarding.offer_days_per_week} day${onboarding.offer_days_per_week === 1 ? "" : "s"}/week`
      : null,
    formatOfferPrice(onboarding.offer_price_cents, onboarding.offer_is_paid),
  ].filter(Boolean);

  return (
    <>
      <section className="rounded-2xl border border-border-soft bg-surface p-6">
        <h2 className="text-sm font-semibold text-text-primary">Audience</h2>
        <p className="mt-1 text-sm text-text-muted">Where your community lives.</p>
        <dl className="mt-5 space-y-4">
          <OnboardingInfoRow label="Platforms" value={platforms} />
          <OnboardingInfoRow
            label="Social handles"
            value={formatPlatformHandles(onboarding.raw ?? undefined)}
          />
          <OnboardingInfoRow
            label="Following size"
            value={onboardingValue(onboarding.audience_size)}
          />
          <OnboardingInfoRow
            label="Followers ask for"
            value={onboardingValue(onboarding.audience_asks)}
          />
        </dl>
      </section>

      <section className="rounded-2xl border border-border-soft bg-surface p-6">
        <h2 className="text-sm font-semibold text-text-primary">Niche</h2>
        <p className="mt-1 text-sm text-text-muted">What you coach and who you help.</p>
        <dl className="mt-5 space-y-4">
          <OnboardingInfoRow
            label="Specialties"
            value={onboardingList(onboarding.specialties)}
          />
          <OnboardingInfoRow
            label="Experience"
            value={
              onboarding.experience_level
                ? EXPERIENCE_LABELS[onboarding.experience_level] ??
                  onboarding.experience_level
                : "—"
            }
          />
          <OnboardingInfoRow
            label="Who you help"
            value={onboardingValue(onboarding.who_you_help)}
          />
          <OnboardingInfoRow
            label="Coaching style"
            value={onboardingValue(onboarding.coaching_style)}
          />
        </dl>
      </section>

      <section className="rounded-2xl border border-border-soft bg-surface p-6">
        <h2 className="text-sm font-semibold text-text-primary">First program</h2>
        <p className="mt-1 text-sm text-text-muted">The offer you launched from onboarding.</p>
        <dl className="mt-5 space-y-4">
          <OnboardingInfoRow
            label="Program shape"
            value={offerParts.length ? offerParts.join(" · ") : "—"}
          />
        </dl>
      </section>
    </>
  );
}

function OnboardingInfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium text-text-muted">{label}</dt>
      <dd className="mt-1 text-sm leading-relaxed text-text-primary">{value}</dd>
    </div>
  );
}

/**
 * Phone mock that mirrors the mobile Coaching tab's coach card so the coach
 * sees exactly how they appear to clients while editing.
 */
function CoachProfilePreview({
  name,
  brandName,
  handle,
  bio,
  pitch,
  photoUrl,
}: {
  name: string;
  brandName: string;
  handle: string;
  bio: string;
  pitch: string;
  photoUrl: string | null;
}) {
  const display = brandName.trim() || name.trim() || "Your coach";
  return (
    <div className="mx-auto w-full max-w-[390px]">
      <p className="mb-3 text-center text-xs font-medium text-text-muted">Client preview</p>
      <div className="relative flex min-h-[844px] flex-col overflow-hidden rounded-[3rem] border-[10px] border-[#1c1c1e] bg-black shadow-2xl shadow-black/60">
        {/* Dynamic Island */}
        <div className="flex shrink-0 justify-center pt-3">
          <div className="h-[30px] w-[118px] rounded-full bg-black ring-1 ring-white/10" />
        </div>

        <div className="flex flex-1 flex-col px-5 pb-6 pt-5">
          <p className="text-[10px] font-bold uppercase tracking-[1.1px] text-primary">Get Help</p>
          <h3
            className="mt-1 text-[34px] font-bold leading-[38px] tracking-[-1.4px] text-white"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Coaching
          </h3>

          {/* coach card — mirrors CoachingScreen */}
          <div className="mt-4 flex items-center gap-3.5 rounded-[22px] border border-white/10 bg-[#151517] p-4 shadow-lg shadow-black/20">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary text-sm font-bold text-black">
              {photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photoUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                initialsFrom(display)
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-extrabold uppercase tracking-[1.1px] text-zinc-500">
                Your coach
              </p>
              <p
                className="truncate text-xl font-bold leading-tight tracking-[-0.4px] text-white"
                style={{ fontFamily: "var(--font-display)" }}
              >
                {display}
              </p>
              {handle.trim() ? (
                <p className="truncate text-[13px] font-semibold text-zinc-400">@{handle.trim()}</p>
              ) : null}
            </div>
          </div>

          {bio.trim() ? (
            <p className="mt-3 text-sm leading-relaxed text-zinc-300">{bio.trim()}</p>
          ) : pitch.trim() ? (
            <p className="mt-3 text-sm leading-relaxed text-zinc-300">{pitch.trim()}</p>
          ) : (
            <p className="mt-3 text-sm leading-relaxed text-zinc-600">
              Your bio shows here for clients…
            </p>
          )}

          <div className="mt-4 flex-1 rounded-[22px] border border-white/10 bg-[#151517] p-[18px]">
            <p className="text-lg font-bold tracking-[-0.4px] text-white">Your program</p>
            <p className="mt-1 text-[13px] font-extrabold text-primary">Week 1</p>
            <div className="mt-3 space-y-3">
              <div className="rounded-2xl bg-[#1f1f22] p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[15px] font-bold text-white">Day 1</p>
                  <span className="rounded-full bg-primary px-3.5 py-1.5 text-[13px] font-bold text-black">
                    Mark done
                  </span>
                </div>
                <p className="mt-2 text-[13px] text-zinc-500">Assigned workouts appear here</p>
              </div>
              <div className="rounded-2xl bg-[#1f1f22] p-3.5 opacity-70">
                <p className="text-[15px] font-bold text-white">Day 2</p>
                <p className="mt-2 text-[13px] text-zinc-500">Rest / no exercises</p>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled
            className="mt-4 flex h-[54px] w-full items-center justify-center gap-2 rounded-[18px] bg-primary text-[15px] font-bold text-black"
          >
            Log today&apos;s check-in
          </button>
        </div>

        {/* Home indicator */}
        <div className="flex shrink-0 justify-center pb-2 pt-1">
          <div className="h-1 w-28 rounded-full bg-white/25" />
        </div>
      </div>
    </div>
  );
}
