"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Bell,
  Camera,
  Check,
  Copy,
  Dumbbell,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  Search,
  UserRound,
  UserPlus,
  Users,
  Video,
  X,
} from "lucide-react";

import { CoachingClientPreview } from "./CoachingClientPreview";
import { AddClientModal } from "./AddClientModal";

import {
  CoachingApiError,
  clearCoachToken,
  coachLogin,
  fetchClientDeepDive,
  fetchCoachOnboarding,
  fetchCoachLiveChat,
  fetchCoachLiveSessions,
  fetchCoachProfile,
  deletePresaleLead,
  fetchMyPresale,
  fetchMyStorefrontDuo,
  fetchPublicCoaches,
  saveMyStorefrontDuo,
  fetchCohort,
  fetchCurrentCoachLive,
  getCoachToken,
  deleteCoachLiveChat,
  endCoachLive,
  joinCoachLiveAsHost,
  linkClientProfile,
  markCoachNotificationsRead,
  saveCoachOnboarding,
  searchFitfoProfiles,
  sendCoachLiveChat,
  startCoachLive,
  unlinkClientProfile,
  updateCoachPassword,
  updateCoachProfile,
  uploadCoachAvatar,
  type CoachLiveChatMessage,
  type CoachLiveJoin,
  type CoachLiveSession,
  type ClientDeepDive,
  type ClientIntakeResponse,
  type ClientMobileProfile,
  type CoachNotification,
  type CoachOnboarding as CoachOnboardingData,
  type CoachOnboardingUpdate,
  type CoachPublicProfileData,
  type CoachProfile,
  type CohortClient,
  type CohortLead,
  type LinkedCreatorProfile,
  type MyPresale,
  type ProfileSearchResult,
  type CohortOverview,
  type CommunityMembership,
  type PublicCoachListItem,
  type StorefrontDuoConfig,
  type DuoCoachConfig,
} from "@/lib/coachingApi";
import { CoachMessagesPanel } from "./CoachMessagesPanel";
import { CoachOnboarding } from "./CoachOnboarding";
import { CoachOverviewPanel } from "./CoachOverviewPanel";
import { ProgramsPanel } from "./ProgramsPanel";
import { CoachShareLink } from "./CoachShareLink";
import { AvatarCropper } from "./AvatarCropper";
import { Field, TagInput, TextList, ToggleField, inputCls } from "./coachOnboardingUi";
import { normalizeImageFile } from "@/lib/normalizeImageFile";

type View = "overview" | "clients" | "programs" | "messages" | "calls" | "settings";

function clientLabel(c: { preferred_name?: string | null; name?: string | null }): string {
  return c.preferred_name || c.name || "Unnamed";
}

function leadLabel(l: CohortLead): string {
  return l.name?.trim() || l.phone?.trim() || "Unknown";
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
  const [showAddClient, setShowAddClient] = useState(false);
  const [programClientId, setProgramClientId] = useState<string | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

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
    setProfileMenuOpen(false);
    clearCoachToken();
    setAuthed(false);
    setOverview(null);
    setSelected(null);
  };

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProfileMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [profileMenuOpen]);

  const filteredClients = useMemo(() => {
    const list = overview?.clients ?? [];
    if (!search.trim()) return list;
    const q = search.trim().toLowerCase();
    return list.filter((c) =>
      `${clientLabel(c)} ${c.email ?? ""}`.toLowerCase().includes(q),
    );
  }, [overview?.clients, search]);

  const filteredLeads = useMemo(() => {
    const list = overview?.leads ?? [];
    if (!search.trim()) return list;
    const q = search.trim().toLowerCase();
    return list.filter((l) =>
      `${leadLabel(l)} ${l.phone ?? ""} ${l.email ?? ""}`.toLowerCase().includes(q),
    );
  }, [overview?.leads, search]);

  const rosterCount = (overview?.clients.length ?? 0) + (overview?.leads.length ?? 0);

  const linkedProfileIds = useMemo(() => {
    const ids = new Set<string>();
    for (const client of overview?.clients ?? []) {
      if (client.profile_id) ids.add(client.profile_id);
    }
    return ids;
  }, [overview?.clients]);

  // ── Email + password gate ──────────────────────────────────────────────
  if (!authed) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center px-6 py-10">
        <form
          onSubmit={submitLogin}
          className="w-full max-w-sm rounded-xl border border-border-soft bg-surface p-7 shadow-2xl shadow-black/40"
        >
          <div className="flex items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/vector-no-bg.png" alt="FitFo" className="h-7 w-7" />
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
              FitFo coaching
            </p>
          </div>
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
  // before the dashboard.
  if (
    overview &&
    !justOnboarded &&
    (overview.coach as { onboarded_at?: string | null }).onboarded_at == null
  ) {
    return (
      <main className="flex flex-1 flex-col bg-bg text-text-primary">
        <CoachOnboarding
          coach={{
            id: overview.coach.id,
            name: (overview.coach.name as string) ?? null,
            brand_name: (overview.coach.brand_name as string) ?? null,
            handle: (overview.coach.handle as string) ?? null,
            email: (overview.coach.email as string) ?? null,
            photo_url: (overview.coach.photo_url as string) ?? null,
            pitch: (overview.coach.pitch as string) ?? null,
          }}
          onComplete={() => {
            setJustOnboarded(true);
            setView("settings");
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
    { key: "clients", label: "Clients", icon: Users, count: rosterCount },
    { key: "programs", label: "Programs", icon: Dumbbell },
    { key: "messages", label: "Messages", icon: MessageSquare },
    { key: "calls", label: "Calls", icon: Video },
    { key: "settings", label: "Profile", icon: UserRound },
  ];

  const navLabels: Record<View, string> = {
    overview: "Overview",
    clients: "Clients",
    programs: "Programs",
    messages: "Messages",
    calls: "Calls",
    settings: "Profile",
  };

  const Sidebar = (
    <div className="flex h-full w-64 flex-col border-r border-border-soft bg-surface">
      <div className="flex items-center justify-between px-5 py-5">
        <div>
          <div className="flex items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/vector-no-bg.png" alt="FitFo" className="h-7 w-7" />
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
              FitFo coaching
            </p>
          </div>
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
            className={`text-lg font-bold text-text-primary ${view === "overview" ? "sr-only" : ""}`}
            style={{ fontFamily: "var(--font-display)" }}
          >
            {navLabels[view]}
          </h1>
          <div className="ml-auto flex items-center gap-3">
            {view === "clients" ? (
              <>
                <div className="flex items-center gap-2 rounded-lg border border-border-soft bg-surface px-3 py-1.5">
                  <Search size={15} className="text-text-muted" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search clients & leads"
                    className="w-40 bg-transparent text-sm text-text-primary outline-none placeholder:text-text-muted sm:w-56"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddClient(true)}
                  className="hidden rounded-xl bg-primary px-3.5 py-2 text-sm font-semibold text-black transition hover:bg-primary-bright sm:inline-flex"
                >
                  Add client
                </button>
              </>
            ) : null}
            <NotificationsBell
              items={overview?.notifications ?? []}
              unread={overview?.notifications_unread ?? 0}
              onViewClients={() => {
                setSelected(null);
                setView("clients");
              }}
            />
            <button
              type="button"
              onClick={() => setProfileMenuOpen(true)}
              className="flex items-center gap-2 rounded-full border border-border-soft bg-surface py-1 pl-1 pr-3 transition hover:border-primary/35"
              aria-haspopup="dialog"
              aria-expanded={profileMenuOpen}
            >
              <span className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full bg-primary text-[11px] font-bold text-black">
                {coach?.photo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={coach.photo_url as string}
                    alt=""
                    className="h-full w-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  initialsFrom(coachName)
                )}
              </span>
              <span className="hidden text-sm font-medium text-text-primary sm:block">
                {(coach?.name as string) || coachName}
              </span>
            </button>
          </div>
        </header>

        {profileMenuOpen ? (
          <div
            className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[72px] sm:justify-end sm:px-8 sm:pt-[72px]"
            onClick={() => setProfileMenuOpen(false)}
            role="presentation"
          >
            <div
              className="w-full max-w-[280px] overflow-hidden rounded-2xl border border-border-soft bg-surface shadow-2xl shadow-black/40"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby="coach-profile-menu-title"
            >
              <div className="flex items-center gap-3 border-b border-border-soft px-4 py-4">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary text-sm font-bold text-black">
                  {coach?.photo_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={coach.photo_url as string}
                      alt=""
                      className="h-full w-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    initialsFrom(coachName)
                  )}
                </span>
                <div className="min-w-0">
                  <p id="coach-profile-menu-title" className="truncate text-sm font-semibold text-text-primary">
                    {(coach?.name as string) || coachName}
                  </p>
                  {typeof coach?.email === "string" && coach.email ? (
                    <p className="truncate text-xs text-text-muted">{coach.email}</p>
                  ) : null}
                </div>
              </div>
              <div className="p-2">
                <button
                  type="button"
                  onClick={signOut}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-text-secondary transition hover:bg-surface-muted hover:text-text-primary"
                >
                  <LogOut size={17} />
                  Sign out
                </button>
              </div>
            </div>
          </div>
        ) : null}

        <main className="flex-1 px-3 py-5 sm:px-5">
          <div className="mx-auto max-w-6xl">
            {selected ? (
              <ClientProfileScreen
                client={selected}
                onBack={() => setSelected(null)}
                onBuildProgram={() => {
                  setProgramClientId(selected.id);
                  setSelected(null);
                  setView("programs");
                }}
              />
            ) : loading && !overview ? (
              <p className="text-text-muted">Loading cohort…</p>
            ) : error ? (
              <p className="text-red-400">{error}</p>
            ) : !overview ? null : view === "overview" ? (
              <CoachOverviewPanel
                overview={overview}
                stats={stats}
                onPick={setSelected}
                onViewAllClients={() => setView("clients")}
              />
            ) : view === "clients" ? (
              <div className="space-y-4">
                <div className="flex justify-end sm:hidden">
                  <button
                    type="button"
                    onClick={() => setShowAddClient(true)}
                    className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-black"
                  >
                    Add client
                  </button>
                </div>
                <ClientsTable
                  clients={filteredClients}
                  leads={filteredLeads}
                  onPick={setSelected}
                />
              </div>
            ) : view === "programs" ? (
              <ProgramsPanel clients={overview.clients} initialClientId={programClientId} />
            ) : view === "messages" ? (
              <CoachMessagesPanel
                clients={overview.clients}
                onAddClient={() => setShowAddClient(true)}
              />
            ) : view === "calls" ? (
              <CoachCallsPanel
                coach={overview.coach}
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
            ) : (
              <div className="space-y-4">
                <CoachSettingsPanel
                  coach={overview.coach}
                  creator={overview.creator}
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
              </div>
            )}
          </div>
        </main>
      </div>

      {showAddClient ? (
        <AddClientModal
          existingProfileIds={linkedProfileIds}
          onClose={() => setShowAddClient(false)}
          onAdded={() => void load()}
        />
      ) : null}
    </div>
  );
}

function timeAgo(iso?: string | null): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}

function NotificationsBell({
  items,
  unread,
  onViewClients,
}: {
  items: CoachNotification[];
  unread: number;
  onViewClients: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [localUnread, setLocalUnread] = useState(unread);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setLocalUnread(unread);
  }, [unread]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && localUnread > 0) {
      setLocalUnread(0);
      void markCoachNotificationsRead().catch(() => undefined);
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-label="Notifications"
        onClick={toggle}
        className="relative flex h-9 w-9 items-center justify-center rounded-full border border-border-soft bg-surface text-text-secondary transition hover:text-text-primary"
      >
        <Bell size={17} />
        {localUnread > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-black">
            {localUnread > 9 ? "9+" : localUnread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="absolute right-0 top-11 z-30 w-80 overflow-hidden rounded-xl border border-border-soft bg-surface shadow-2xl">
          <div className="border-b border-border-soft px-4 py-3">
            <p className="text-sm font-bold text-text-primary">Notifications</p>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {items.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-text-muted">
                Nothing yet. New clients and activity show up here.
              </p>
            ) : (
              items.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    if (n.kind === "new_client") onViewClients();
                  }}
                  className="flex w-full items-start gap-3 border-b border-border-soft/60 px-4 py-3 text-left transition last:border-0 hover:bg-surface-muted"
                >
                  <span
                    className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                      n.read_at ? "bg-transparent" : "bg-primary"
                    }`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-text-primary">
                      {n.title}
                    </span>
                    {n.body ? (
                      <span className="mt-0.5 block text-[13px] text-text-secondary">
                        {n.body}
                      </span>
                    ) : null}
                    <span className="mt-0.5 block text-[11px] text-text-muted">
                      {timeAgo(n.created_at)}
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ClientsTable({
  clients,
  leads,
  onPick,
}: {
  clients: CohortClient[];
  leads: CohortLead[];
  onPick: (c: CohortClient) => void;
}) {
  const hasRows = clients.length > 0 || leads.length > 0;

  return (
    <section className="overflow-hidden rounded-xl border border-border-soft bg-surface">
      <div className="max-h-[calc(100vh-12rem)] overflow-auto">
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
            {leads.map((l) => {
              const name = leadLabel(l);
              return (
                <tr
                  key={`lead-${l.id}`}
                  className="border-b border-border-soft/60 transition last:border-0 hover:bg-surface-muted/40"
                >
                  <td className="px-5 py-3">
                    <span className="font-medium text-text-primary">{name}</span>
                    {l.phone ? (
                      <span className="mt-0.5 block text-xs text-text-muted">{l.phone}</span>
                    ) : null}
                  </td>
                  <td className="px-5 py-3 text-text-secondary">Presale</td>
                  <td className="px-5 py-3">
                    <span className="rounded-full border border-sky-500/20 bg-sky-500/10 px-2 py-0.5 text-xs text-sky-300">
                      Lead
                    </span>
                  </td>
                  <td className="px-5 py-3 text-text-secondary">
                    {relativeTime(l.created_at)}
                  </td>
                  <td className="px-5 py-3 text-text-muted">—</td>
                  <td className="px-5 py-3 text-text-muted">—</td>
                  <td className="px-5 py-3 text-text-muted">—</td>
                </tr>
              );
            })}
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
            {!hasRows ? (
              <tr>
                <td colSpan={7} className="px-5 py-12 text-center text-text-muted">
                  No clients or leads found.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type ProfileTab = "overview" | "logs" | "checkins" | "body" | "habits";

const PROFILE_TABS: { key: ProfileTab; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "logs", label: "Logs" },
  { key: "checkins", label: "Check-ins" },
  { key: "body", label: "Body" },
  { key: "habits", label: "Habits" },
];

function gv(row: unknown, key: string): unknown {
  return row && typeof row === "object" ? (row as Record<string, unknown>)[key] : undefined;
}
function gstr(row: unknown, key: string): string {
  const v = gv(row, key);
  return v == null ? "" : String(v);
}
function gnum(row: unknown, key: string): number | null {
  const v = gv(row, key);
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function fmtDate(v: unknown): string {
  const s = v == null ? "" : String(v);
  if (!s) return "—";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
function pctLabel(v: number | null): string {
  return v == null ? "—" : `${Math.round(v)}%`;
}

/** Full-screen, all-in-one coach view of a single client. */
function ClientProfileScreen({
  client,
  onBack,
  onBuildProgram,
}: {
  client: CohortClient;
  onBack: () => void;
  onBuildProgram?: () => void;
}) {
  const [data, setData] = useState<ClientDeepDive | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ProfileTab>("overview");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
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

  const latestWeight = data?.weight?.[0]?.weight_lbs ?? null;
  const adherencePctVal =
    gnum(data?.adherence?.[0], "workout_adherence_pct") ??
    client.adherence?.workout_adherence_pct ??
    null;

  return (
    <div>
      <button
        onClick={onBack}
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-text-secondary transition hover:text-text-primary"
      >
        ← Back to clients
      </button>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary-soft text-lg font-bold text-primary-soft-text">
            {initialsFrom(clientLabel(client))}
          </div>
          <div>
            <h1
              className="text-2xl font-bold text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {clientLabel(client)}
            </h1>
            <p className="text-sm text-text-secondary">
              {prettify(client.tier ?? "—")} · {prettify(client.status ?? "—")}
              {client.last_activity_at
                ? ` · active ${relativeTime(client.last_activity_at)}`
                : ""}
            </p>
          </div>
        </div>
        <div className="flex flex-col items-end gap-3">
          {onBuildProgram ? (
            <button
              type="button"
              onClick={onBuildProgram}
              className="rounded-[13px] bg-primary px-4 py-2.5 text-sm font-bold text-black transition hover:bg-primary-bright"
            >
              Build program
            </button>
          ) : null}
          <div className="grid grid-cols-4 gap-2.5">
            <MiniStat label="Workouts/wk" value={String(client.workouts_this_week)} />
            <MiniStat label="Adherence" value={pctLabel(adherencePctVal)} />
            <MiniStat
              label="Weight (lb)"
              value={latestWeight != null ? String(Math.round(latestWeight)) : "—"}
            />
            <MiniStat label="Flags" value={String(client.review_flags.length)} />
          </div>
        </div>
      </div>

      <nav className="mt-6 flex gap-1 overflow-x-auto border-b border-border-soft">
        {PROFILE_TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`shrink-0 border-b-2 px-3.5 py-2.5 text-sm font-medium transition ${
              tab === t.key
                ? "border-primary text-text-primary"
                : "border-transparent text-text-muted hover:text-text-secondary"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <div className="mt-6">
        {loading ? (
          <p className="text-text-muted">Loading client…</p>
        ) : error ? (
          <p className="text-red-400">{error}</p>
        ) : data ? (
          tab === "overview" ? (
            <OverviewTab client={client} data={data} />
          ) : tab === "logs" ? (
            <LogsTab data={data} />
          ) : tab === "checkins" ? (
            <CheckinsTab data={data} />
          ) : tab === "body" ? (
            <BodyTab data={data} />
          ) : (
            <HabitsTab data={data} />
          )
        ) : null}
      </div>
    </div>
  );
}

function ProfileCard({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border-soft bg-surface p-5">
      {title ? (
        <h3 className="mb-3 text-sm font-semibold text-text-primary">{title}</h3>
      ) : null}
      {children}
    </section>
  );
}

function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="text-sm text-text-muted">{children}</p>;
}

function OverviewTab({ client, data }: { client: CohortClient; data: ClientDeepDive }) {
  const cycle = data.cycles?.[0];
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <ProfileCard title="FitFo app account">
        <LinkFitfoAccount
          clientId={client.id}
          initialLinked={Boolean((data.client as { profile_id?: string }).profile_id)}
        />
      </ProfileCard>

      <ProfileCard title="Current cycle">
        {cycle ? (
          <div className="space-y-1.5 text-sm text-text-secondary">
            <p>
              <span className="text-text-primary">Cycle {gstr(cycle, "cycle_number") || "—"}</span>{" "}
              · {fmtDate(gv(cycle, "start_date"))} → {fmtDate(gv(cycle, "end_date"))}
            </p>
            <p>
              {data.workouts.length} sessions logged · {data.prs.length} PRs ·{" "}
              {data.measurements.length} measurements
            </p>
          </div>
        ) : (
          <EmptyNote>No active cycle.</EmptyNote>
        )}
      </ProfileCard>

      {data.mobile || data.intake ? (
        <div className="lg:col-span-2">
          <ProfileCard>
            <ClientOnboardingPanel mobile={data.mobile ?? null} intake={data.intake ?? null} />
          </ProfileCard>
        </div>
      ) : null}

      <div className="lg:col-span-2">
        <ProfileCard title={`Recent weekly check-ins (${data.weekly_check_ins.length})`}>
          {data.weekly_check_ins.length ? (
            <div className="space-y-2">
              {data.weekly_check_ins.slice(0, 4).map((w, i) => (
                <div
                  key={i}
                  className="rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-secondary"
                >
                  <span className="text-text-primary">{fmtDate(gv(w, "week_start"))}</span> · workout{" "}
                  {pctLabel(gnum(w, "adherence_workout_pct"))} · nutrition{" "}
                  {pctLabel(gnum(w, "adherence_nutrition_pct"))}
                </div>
              ))}
            </div>
          ) : (
            <EmptyNote>No weekly check-ins yet.</EmptyNote>
          )}
        </ProfileCard>
      </div>
    </div>
  );
}

function LogsTab({ data }: { data: ClientDeepDive }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const logsBySession = useMemo(() => {
    const map = new Map<string, Record<string, unknown>[]>();
    for (const log of data.workout_logs ?? []) {
      const sid = gstr(log, "session_id");
      if (!sid) continue;
      const arr = map.get(sid) ?? [];
      arr.push(log);
      map.set(sid, arr);
    }
    return map;
  }, [data.workout_logs]);

  const sessions = useMemo(() => {
    return [...data.workouts].sort((a, b) => {
      const ta = new Date(gstr(a, "completed_at") || gstr(a, "scheduled_for") || 0).getTime();
      const tb = new Date(gstr(b, "completed_at") || gstr(b, "scheduled_for") || 0).getTime();
      return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
    });
  }, [data.workouts]);

  if (!sessions.length) {
    return (
      <ProfileCard>
        <EmptyNote>No workout sessions logged yet.</EmptyNote>
      </ProfileCard>
    );
  }

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="space-y-2.5">
      {sessions.map((s, i) => {
        const sid = gstr(s, "id");
        const sets = logsBySession.get(sid) ?? [];
        const isOpen = expanded.has(sid);
        const when = gv(s, "completed_at") || gv(s, "scheduled_for");
        const completed = Boolean(gv(s, "completed_at"));
        return (
          <div key={sid || i} className="rounded-xl border border-border-soft bg-surface">
            <button
              onClick={() => sid && toggle(sid)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
            >
              <div>
                <p className="text-sm font-semibold text-text-primary">
                  {fmtDate(when)}
                  {gv(s, "day") ? <span className="text-text-muted"> · Day {gstr(s, "day")}</span> : null}
                </p>
                <p className="text-xs text-text-muted">
                  {completed ? "Completed" : "Scheduled"}
                  {gv(s, "duration_min") ? ` · ${gstr(s, "duration_min")} min` : ""}
                  {gv(s, "rating") ? ` · rated ${gstr(s, "rating")}/5` : ""}
                  {sets.length ? ` · ${sets.length} sets` : ""}
                </p>
              </div>
              <span className="shrink-0 text-xs text-text-muted">{isOpen ? "Hide" : "View sets"}</span>
            </button>
            {isOpen ? (
              <div className="border-t border-border-soft px-4 py-3">
                {gv(s, "notes") ? (
                  <p className="mb-2 text-sm text-text-secondary">{gstr(s, "notes")}</p>
                ) : null}
                {sets.length ? (
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="text-[11px] uppercase tracking-wide text-text-muted">
                        <th className="py-1 pr-3 font-semibold">Exercise</th>
                        <th className="py-1 pr-3 font-semibold">Set</th>
                        <th className="py-1 pr-3 font-semibold">Reps</th>
                        <th className="py-1 pr-3 font-semibold">Weight</th>
                        <th className="py-1 font-semibold">RPE</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...sets]
                        .sort((a, b) => (gnum(a, "set_number") ?? 0) - (gnum(b, "set_number") ?? 0))
                        .map((log, li) => (
                          <tr key={li} className="border-t border-border-soft/60">
                            <td className="py-1.5 pr-3 text-text-primary">{gstr(log, "exercise_name")}</td>
                            <td className="py-1.5 pr-3 text-text-secondary">{gstr(log, "set_number") || "—"}</td>
                            <td className="py-1.5 pr-3 text-text-secondary">{gstr(log, "reps") || "—"}</td>
                            <td className="py-1.5 pr-3 text-text-secondary">
                              {gnum(log, "weight_lbs") != null ? `${gstr(log, "weight_lbs")} lb` : "—"}
                            </td>
                            <td className="py-1.5 text-text-secondary">{gstr(log, "rpe") || "—"}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                ) : (
                  <EmptyNote>No set-by-set logs recorded for this session.</EmptyNote>
                )}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function CheckinsTab({ data }: { data: ClientDeepDive }) {
  return (
    <div className="space-y-5">
      <ProfileCard title={`Weekly check-ins (${data.weekly_check_ins.length})`}>
        {data.weekly_check_ins.length ? (
          <div className="space-y-3">
            {data.weekly_check_ins.map((w, i) => (
              <div key={i} className="rounded-lg border border-border-soft bg-surface-muted p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-text-primary">{fmtDate(gv(w, "week_start"))}</p>
                  <p className="text-xs text-text-muted">
                    workout {pctLabel(gnum(w, "adherence_workout_pct"))} · nutrition{" "}
                    {pctLabel(gnum(w, "adherence_nutrition_pct"))}
                    {gnum(w, "weight_lbs") != null ? ` · ${Math.round(gnum(w, "weight_lbs")!)} lb` : ""}
                  </p>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary">
                  {gnum(w, "energy_level") != null ? <span>Energy {gstr(w, "energy_level")}/5</span> : null}
                  {gnum(w, "sleep_quality") != null ? <span>Sleep {gstr(w, "sleep_quality")}/5</span> : null}
                  {gnum(w, "stress_level") != null ? <span>Stress {gstr(w, "stress_level")}/5</span> : null}
                  {gnum(w, "hunger_level") != null ? <span>Hunger {gstr(w, "hunger_level")}/5</span> : null}
                </div>
                {gv(w, "what_worked") ? (
                  <p className="mt-2 text-sm text-text-secondary">
                    <span className="text-text-muted">Worked:</span> {gstr(w, "what_worked")}
                  </p>
                ) : null}
                {gv(w, "what_did_not") ? (
                  <p className="mt-1 text-sm text-text-secondary">
                    <span className="text-text-muted">Struggled:</span> {gstr(w, "what_did_not")}
                  </p>
                ) : null}
                {gv(w, "next_week_focus") ? (
                  <p className="mt-1 text-sm text-text-secondary">
                    <span className="text-text-muted">Next:</span> {gstr(w, "next_week_focus")}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <EmptyNote>No weekly check-ins yet.</EmptyNote>
        )}
      </ProfileCard>

      <ProfileCard title={`Daily check-ins (${data.checkins.length})`}>
        {data.checkins.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead>
                <tr className="text-[11px] uppercase tracking-wide text-text-muted">
                  <th className="py-1.5 pr-3 font-semibold">Date</th>
                  <th className="py-1.5 pr-3 font-semibold">Workout</th>
                  <th className="py-1.5 pr-3 font-semibold">Nutrition</th>
                  <th className="py-1.5 pr-3 font-semibold">Weight</th>
                  <th className="py-1.5 pr-3 font-semibold">Mood</th>
                  <th className="py-1.5 font-semibold">Sleep</th>
                </tr>
              </thead>
              <tbody>
                {data.checkins.slice(0, 30).map((c, i) => (
                  <tr key={i} className="border-t border-border-soft/60">
                    <td className="py-1.5 pr-3 text-text-primary">{fmtDate(gv(c, "date"))}</td>
                    <td className="py-1.5 pr-3 text-text-secondary">{prettify(gstr(c, "workout_completed")) || "—"}</td>
                    <td className="py-1.5 pr-3 text-text-secondary">{prettify(gstr(c, "nutrition_on_plan")) || "—"}</td>
                    <td className="py-1.5 pr-3 text-text-secondary">
                      {gnum(c, "weight") != null ? `${gstr(c, "weight")} lb` : "—"}
                    </td>
                    <td className="py-1.5 pr-3 text-text-secondary">{gstr(c, "mood") || "—"}</td>
                    <td className="py-1.5 text-text-secondary">
                      {gnum(c, "sleep_hours") != null ? `${gstr(c, "sleep_hours")}h` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyNote>No daily check-ins yet.</EmptyNote>
        )}
      </ProfileCard>
    </div>
  );
}

function BodyTab({ data }: { data: ClientDeepDive }) {
  const measureCols: { key: string; label: string }[] = [
    { key: "waist_in", label: "Waist" },
    { key: "hips_in", label: "Hips" },
    { key: "chest_in", label: "Chest" },
    { key: "arm_in", label: "Arm" },
    { key: "thigh_in", label: "Thigh" },
    { key: "neck_in", label: "Neck" },
    { key: "bf_pct", label: "BF%" },
  ];
  return (
    <div className="space-y-5">
      <ProfileCard title={`Weight trend (${data.weight.length})`}>
        {data.weight.length ? (
          <div className="space-y-1.5">
            {data.weight.slice(0, 20).map((w, i) => (
              <div key={i} className="flex items-center justify-between text-sm">
                <span className="text-text-secondary">{fmtDate(w.date)}</span>
                <span className="text-text-primary">
                  {w.weight_lbs != null ? `${w.weight_lbs} lb` : "—"}
                  {gnum(w, "rolling_7day_lbs") != null ? (
                    <span className="text-text-muted"> · 7d {Math.round(gnum(w, "rolling_7day_lbs")!)}</span>
                  ) : null}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <EmptyNote>No weight entries yet.</EmptyNote>
        )}
      </ProfileCard>

      <ProfileCard title={`Body measurements (${data.measurements.length})`}>
        {data.measurements.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead>
                <tr className="text-[11px] uppercase tracking-wide text-text-muted">
                  <th className="py-1.5 pr-3 font-semibold">Date</th>
                  {measureCols.map((c) => (
                    <th key={c.key} className="py-1.5 pr-3 font-semibold">{c.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.measurements.map((m, i) => (
                  <tr key={i} className="border-t border-border-soft/60">
                    <td className="py-1.5 pr-3 text-text-primary">{fmtDate(gv(m, "date"))}</td>
                    {measureCols.map((c) => (
                      <td key={c.key} className="py-1.5 pr-3 text-text-secondary">
                        {gnum(m, c.key) != null ? gstr(m, c.key) : "—"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyNote>No body measurements yet.</EmptyNote>
        )}
      </ProfileCard>
    </div>
  );
}

function HabitsTab({ data }: { data: ClientDeepDive }) {
  const habits = data.habits ?? [];
  const streakByHabit = useMemo(() => {
    const map = new Map<string, Record<string, unknown>>();
    for (const s of data.habit_streaks ?? []) {
      const id = gstr(s, "habit_id");
      if (id) map.set(id, s);
    }
    return map;
  }, [data.habit_streaks]);

  const logsByHabit = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of data.habit_logs ?? []) {
      if (gv(l, "completed") === false) continue;
      const id = gstr(l, "habit_id");
      if (id) map.set(id, (map.get(id) ?? 0) + 1);
    }
    return map;
  }, [data.habit_logs]);

  if (!habits.length) {
    return (
      <ProfileCard>
        <EmptyNote>No habits set up for this client yet.</EmptyNote>
      </ProfileCard>
    );
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {habits.map((h, i) => {
        const id = gstr(h, "id");
        const streak = streakByHabit.get(id);
        const active = gv(h, "is_active") !== false;
        return (
          <ProfileCard key={id || i}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-text-primary">
                  {gv(h, "icon") ? `${gstr(h, "icon")} ` : ""}
                  {gstr(h, "name") || "Habit"}
                </p>
                <p className="mt-0.5 text-xs text-text-muted">
                  {prettify(gstr(h, "cadence")) || "Daily"}
                  {gnum(h, "target_per_week") != null ? ` · ${gstr(h, "target_per_week")}x / week` : ""}
                  {active ? "" : " · inactive"}
                </p>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <MiniStat label="Current" value={String(gnum(streak, "current_streak") ?? 0)} />
              <MiniStat label="Longest" value={String(gnum(streak, "longest_streak") ?? 0)} />
              <MiniStat label="Logged" value={String(logsByHabit.get(id) ?? 0)} />
            </div>
            {streak && gv(streak, "last_completed") ? (
              <p className="mt-2 text-xs text-text-muted">
                Last done {fmtDate(gv(streak, "last_completed"))}
              </p>
            ) : null}
          </ProfileCard>
        );
      })}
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

function prettify(value: unknown): string {
  return String(value ?? "")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * All answers the client has shared during account and coaching onboarding.
 * The two flows stay distinct because a client's current coaching brief may
 * deliberately differ from their original FitFo setup.
 */
function ClientOnboardingPanel({
  mobile,
  intake,
}: {
  mobile: ClientMobileProfile | null;
  intake: ClientIntakeResponse | null;
}) {
  const ob = mobile?.onboarding ?? null;
  const goals = Array.isArray(ob?.goals)
    ? ob.goals
    : ob?.goals
      ? [String(ob.goals)]
      : [];
  const brief = intake?.extra ?? null;
  const accountEquipment = listValues(ob?.available_equipment);
  const briefEquipment = listValues(intake?.equipment);
  const foodRestrictions = listValues(intake?.food_restrictions ?? brief?.food_restrictions);
  const trainingDays = listValues(brief?.training_days);
  const latestWeight = latestAppWeight(mobile?.body_weight) ?? ob?.weight_lbs ?? null;
  const sessions = mobile?.completed_workouts?.length ?? 0;
  const lastWorkoutAt = latestCompletedWorkoutAt(mobile?.completed_workouts);
  const appDetails = [
    { label: "Age", value: ob?.age ? `${ob.age} years` : null },
    { label: "Sex", value: ob?.sex ? prettify(ob.sex) : null },
    { label: "Birthday", value: formatCalendarDate(ob?.birth_date) },
    { label: "Height", value: formatHeight(ob?.height_inches) },
    { label: "Starting weight", value: pounds(ob?.weight_lbs) },
    { label: "Current weight", value: pounds(latestWeight) },
    { label: "Experience", value: ob?.experience_level ? prettify(ob.experience_level) : null },
    { label: "Training split", value: ob?.training_split ? prettify(ob.training_split) : null },
    { label: "Days per week", value: ob?.days_per_week ? `${ob.days_per_week} days` : null },
  ];
  const briefDetails = [
    { label: "Primary goal", value: intake?.primary_goal ? prettify(intake.primary_goal) : null },
    { label: "Goal timeframe", value: brief?.goal_timeframe ? prettify(brief.goal_timeframe) : null },
    {
      label: "Training experience",
      value: intake?.experience_level ? prettify(intake.experience_level) : null,
    },
    { label: "Available days", value: trainingDays.length ? trainingDays.map(prettify).join(", ") : null },
    {
      label: "Training frequency",
      value: intake?.sessions_per_week ? `${intake.sessions_per_week} days / week` : null,
    },
    { label: "Session length", value: intake?.time_per_session ? `${intake.time_per_session} min` : null },
    {
      label: "Nutrition support",
      value: brief?.nutrition_support ? prettify(brief.nutrition_support) : null,
    },
  ];

  return (
    <DrawerSection title="Client onboarding">
      {mobile ? (
        <div className="rounded-lg border border-border-soft bg-surface-muted p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            FitFo setup
          </p>
          {goals.length ? <AnswerPills className="mt-2" label="Goals" values={goals} /> : null}
          <AnswerGrid className="mt-3" details={appDetails} />
          {ob?.custom_split_notes ? <AnswerNote label="Custom split notes" value={ob.custom_split_notes} /> : null}
          {accountEquipment.length ? (
            <AnswerPills className="mt-3" label="Available equipment" values={accountEquipment} />
          ) : null}
          <div className="mt-3 grid grid-cols-3 gap-2">
            <MiniStat label="App sessions" value={String(sessions)} />
            <MiniStat label="Lifts tracked" value={String(mobile.lifts?.length ?? 0)} />
            <MiniStat label="Joined FitFo" value={formatMonthYear(mobile.profile.created_at)} />
          </div>
          {lastWorkoutAt ? (
            <p className="mt-2 text-xs text-text-muted">Last app workout {relativeTime(lastWorkoutAt)}</p>
          ) : null}
        </div>
      ) : null}

      {intake ? (
        <div className="rounded-lg border border-border-soft bg-surface-muted p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">Coaching brief</p>
            {intake.completed_at ? (
              <p className="text-xs text-text-muted">Submitted {fmtDate(intake.completed_at)}</p>
            ) : null}
          </div>
          <AnswerGrid className="mt-3" details={briefDetails} />
          {intake.motivation ? <AnswerNote label="What success looks like" value={intake.motivation} /> : null}
          {briefEquipment.length ? (
            <AnswerPills className="mt-3" label="Reliable equipment" values={briefEquipment} />
          ) : null}
          {foodRestrictions.length ? (
            <AnswerPills className="mt-3" label="Food restrictions" values={foodRestrictions} />
          ) : null}
          {intake.injuries ? <AnswerNote label="Injuries or limitations" value={intake.injuries} /> : null}
          {brief?.extra_notes ? <AnswerNote label="Additional notes" value={brief.extra_notes} /> : null}
        </div>
      ) : null}

      {!mobile && !intake ? <EmptyNote>No onboarding answers yet.</EmptyNote> : null}
    </DrawerSection>
  );
}

function AnswerGrid({
  className = "",
  details,
}: {
  className?: string;
  details: { label: string; value: string | null }[];
}) {
  const answered = details.filter((detail) => detail.value);
  if (!answered.length) return null;
  return (
    <dl className={`grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3 ${className}`}>
      {answered.map((detail) => (
        <div key={detail.label}>
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">{detail.label}</dt>
          <dd className="mt-0.5 text-sm text-text-secondary">{detail.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function AnswerPills({
  className = "",
  label,
  values,
}: {
  className?: string;
  label?: string;
  values: string[];
}) {
  return (
    <div className={className}>
      {label ? <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-text-muted">{label}</p> : null}
      <div className="flex flex-wrap gap-1.5">
        {values.map((value) => (
          <span
            key={value}
            className="rounded-full bg-primary-soft px-2 py-0.5 text-xs text-primary-soft-text"
          >
            {prettify(value)}
          </span>
        ))}
      </div>
    </div>
  );
}

function AnswerNote({ label, value }: { label: string; value: string }) {
  return (
    <div className="mt-3 border-t border-border-soft pt-3">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-1 whitespace-pre-wrap text-sm text-text-secondary">{value}</p>
    </div>
  );
}

function listValues(value: string[] | string | null | undefined): string[] {
  const raw = Array.isArray(value) ? value : value ? [value] : [];
  return raw.map((item) => String(item).trim()).filter(Boolean);
}

function pounds(value: number | null | undefined): string | null {
  return typeof value === "number" && Number.isFinite(value) ? `${Math.round(value)} lb` : null;
}

function formatHeight(value: number | null | undefined): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return `${Math.floor(value / 12)}′ ${Math.round(value % 12)}″`;
}

function formatCalendarDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function formatMonthYear(value: unknown): string {
  if (!value) return "—";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleDateString(undefined, { month: "short", year: "numeric" });
}

function latestAppWeight(
  weights: { weight_lbs?: number | null; recorded_at?: string | null }[] | undefined,
): number | null {
  if (!weights?.length) return null;
  return weights.reduce<{ value: number; timestamp: number } | null>((latest, weight) => {
    if (typeof weight.weight_lbs !== "number" || !Number.isFinite(weight.weight_lbs)) return latest;
    const timestamp = weight.recorded_at ? new Date(weight.recorded_at).getTime() : 0;
    return !latest || timestamp >= latest.timestamp ? { value: weight.weight_lbs, timestamp } : latest;
  }, null)?.value ?? null;
}

function latestCompletedWorkoutAt(workouts: Record<string, unknown>[] | undefined): string | null {
  const latest = workouts?.reduce<string | null>((current, workout) => {
    const completedAt = typeof workout.completed_at === "string" ? workout.completed_at : null;
    if (!completedAt) return current;
    return !current || new Date(completedAt).getTime() > new Date(current).getTime() ? completedAt : current;
  }, null);
  return latest ?? null;
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border-soft bg-surface-muted px-2.5 py-2 text-center">
      <div className="text-lg font-bold text-text-primary">{value}</div>
      <div className="mt-0.5 text-[10px] font-medium uppercase tracking-wide text-text-muted">
        {label}
      </div>
    </div>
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

type AgoraClient = import("agora-rtc-sdk-ng").IAgoraRTCClient;
type AgoraLocalTrack = import("agora-rtc-sdk-ng").ILocalTrack;
type AgoraCameraTrack = import("agora-rtc-sdk-ng").ICameraVideoTrack;

function CoachLiveControl() {
  const [current, setCurrent] = useState<CoachLiveSession | null>(null);
  const [recent, setRecent] = useState<CoachLiveSession[]>([]);
  const [join, setJoin] = useState<CoachLiveJoin | null>(null);
  const [title, setTitle] = useState("Live coaching");
  const [phase, setPhase] = useState<"loading" | "idle" | "starting" | "live" | "ending">(
    "loading",
  );
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLDivElement | null>(null);
  const clientRef = useRef<AgoraClient | null>(null);
  const tracksRef = useRef<AgoraLocalTrack[]>([]);

  const activeSessionId = join?.session_id ?? current?.id ?? null;
  const isLive = phase === "live";
  const hasServerLive = current?.status === "live";

  const loadLiveState = useCallback(async () => {
    try {
      const [currentPayload, sessionsPayload] = await Promise.all([
        fetchCurrentCoachLive(),
        fetchCoachLiveSessions(),
      ]);
      if ("id" in currentPayload && currentPayload.status === "live") {
        setCurrent(currentPayload);
        setTitle(currentPayload.title || "Live coaching");
      } else {
        setCurrent(null);
      }
      setRecent((sessionsPayload.sessions ?? []).slice(0, 4));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load live status.");
    } finally {
      setPhase((prev) => (prev === "loading" ? "idle" : prev));
    }
  }, []);

  useEffect(() => {
    void loadLiveState();
    return () => {
      void cleanupAgora();
    };
  }, [loadLiveState]);

  const cleanupAgora = async () => {
    const tracks = tracksRef.current;
    tracksRef.current = [];
    for (const track of tracks) {
      try {
        track.stop();
        track.close();
      } catch {
        /* ignore */
      }
    }
    const client = clientRef.current;
    clientRef.current = null;
    if (client) {
      try {
        await client.unpublish();
      } catch {
        /* ignore */
      }
      try {
        await client.leave();
      } catch {
        /* ignore */
      }
    }
    if (videoRef.current) videoRef.current.innerHTML = "";
  };

  const connectAgora = async (payload: CoachLiveJoin) => {
    if (payload.provider !== "agora") {
      throw new Error("This live provider is not supported in the dashboard yet.");
    }
    await cleanupAgora();
    const AgoraRTC = (await import("agora-rtc-sdk-ng")).default;
    if (!AgoraRTC.checkSystemRequirements()) {
      throw new Error("This browser does not support Agora livestreaming.");
    }
    const client = AgoraRTC.createClient({ mode: "live", codec: "vp8", role: "host" });
    clientRef.current = client;
    await client.setClientRole("host");
    const [audioTrack, videoTrack] = await AgoraRTC.createMicrophoneAndCameraTracks();
    tracksRef.current = [audioTrack, videoTrack];
    await client.join(payload.app_id, payload.channel, payload.token, payload.uid);
    await client.publish(tracksRef.current);
    if (videoRef.current) {
      (videoTrack as AgoraCameraTrack).play(videoRef.current);
    }
  };

  const start = async () => {
    if (phase === "starting" || phase === "ending") return;
    setPhase("starting");
    setError(null);
    try {
      const payload = await startCoachLive(title.trim() || undefined);
      setJoin(payload);
      setCurrent({
        id: payload.session_id,
        coach_id: "",
        title: payload.title ?? title.trim() ?? "Live coaching",
        status: "live",
        provider: payload.provider,
        provider_channel_id: payload.channel,
        started_at: new Date().toISOString(),
      });
      await connectAgora(payload);
      setPhase("live");
      void loadLiveState();
    } catch (err) {
      await cleanupAgora();
      setError(err instanceof Error ? err.message : "Could not start live.");
      setPhase("idle");
    }
  };

  const reconnect = async () => {
    if (!activeSessionId || phase === "starting") return;
    setPhase("starting");
    setError(null);
    try {
      const payload = await joinCoachLiveAsHost(activeSessionId);
      setJoin(payload);
      await connectAgora(payload);
      setPhase("live");
    } catch (err) {
      await cleanupAgora();
      setError(err instanceof Error ? err.message : "Could not reconnect to live.");
      setPhase("idle");
    }
  };

  const end = async () => {
    if (!activeSessionId || phase === "ending") return;
    setPhase("ending");
    setError(null);
    try {
      await cleanupAgora();
      await endCoachLive(activeSessionId);
      setJoin(null);
      setCurrent(null);
      setPhase("idle");
      void loadLiveState();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not end live.");
      setPhase("live");
    }
  };

  return (
    <section className="rounded-xl border border-border-soft bg-surface p-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span
              className={`h-2.5 w-2.5 rounded-full ${hasServerLive ? "bg-red-400" : "bg-text-muted"}`}
            />
            <h2 className="text-sm font-semibold text-text-primary">Coach livestream</h2>
            {hasServerLive ? (
              <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-red-300">
                Live now
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-sm text-text-muted">
            Broadcast to paid coaching subscribers. Viewers join as audience only.
          </p>

          <label className="mt-4 block text-xs font-medium text-text-secondary">
            Stream title
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={isLive}
              maxLength={200}
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary disabled:opacity-60"
            />
          </label>

          {error ? (
            <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
              {error}
            </div>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            {!hasServerLive ? (
              <button
                type="button"
                onClick={() => void start()}
                disabled={phase === "loading" || phase === "starting"}
                className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Video size={16} />
                {phase === "starting" ? "Starting..." : "Go Live"}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void (isLive ? end() : reconnect())}
                  disabled={phase === "starting" || phase === "ending"}
                  className={`inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    isLive
                      ? "bg-red-500 text-white hover:bg-red-400"
                      : "bg-primary text-black hover:bg-primary-bright"
                  }`}
                >
                  <Video size={16} />
                  {phase === "ending" ? "Ending..." : isLive ? "End Stream" : "Open Studio"}
                </button>
                {!isLive ? (
                  <button
                    type="button"
                    onClick={() => void end()}
                    disabled={phase === "ending"}
                    className="rounded-full border border-border-soft px-5 py-2.5 text-sm font-semibold text-text-secondary transition hover:text-text-primary disabled:opacity-50"
                  >
                    End without opening
                  </button>
                ) : null}
              </>
            )}
            <button
              type="button"
              onClick={() => void loadLiveState()}
              className="rounded-full border border-border-soft px-4 py-2.5 text-sm font-semibold text-text-secondary transition hover:text-text-primary"
            >
              Refresh
            </button>
          </div>
        </div>

        <div className="w-full lg:w-72">
          <div className="relative aspect-[9/12] overflow-hidden rounded-xl border border-border-soft bg-black">
            <div ref={videoRef} className="absolute inset-0 h-full w-full" />
            {!isLive ? (
              <div className="absolute inset-0 flex h-full w-full items-center justify-center px-6 text-center text-sm text-text-muted">
                Camera preview appears when studio opens.
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {activeSessionId ? (
        <CoachLiveChatPanel sessionId={activeSessionId} live={hasServerLive} />
      ) : recent.length ? (
        <div className="mt-5 border-t border-border-soft pt-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Recent live sessions
          </p>
          <div className="mt-2 space-y-2">
            {recent.map((session) => (
              <div
                key={session.id}
                className="flex items-center justify-between rounded-lg bg-surface-muted px-3 py-2 text-sm"
              >
                <span className="truncate text-text-secondary">
                  {session.title || "Live coaching"}
                </span>
                <span className="ml-3 shrink-0 text-xs capitalize text-text-muted">
                  {session.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function CoachLiveChatPanel({
  sessionId,
  live,
}: {
  sessionId: string;
  live: boolean;
}) {
  const [messages, setMessages] = useState<CoachLiveChatMessage[]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const payload = await fetchCoachLiveChat(sessionId);
      setMessages(payload.messages ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load live chat.");
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void load(false);
    const id = window.setInterval(() => void load(true), 3000);
    return () => window.clearInterval(id);
  }, [load]);

  const send = async (text: string, kind: "message" | "reaction" = "message") => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const sent = await sendCoachLiveChat(sessionId, body, kind);
      setMessages((prev) => [...prev, sent]);
      if (kind === "message") setMessage("");
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send chat.");
    } finally {
      setSending(false);
    }
  };

  const remove = async (messageId: string) => {
    try {
      await deleteCoachLiveChat(sessionId, messageId);
      setMessages((prev) => prev.filter((item) => item.id !== messageId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete message.");
    }
  };

  return (
    <div className="mt-5 border-t border-border-soft pt-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Live chat
          </p>
          <p className="mt-1 text-sm text-text-muted">
            {live ? "Messages from viewers appear here." : "Chat remains visible for this live."}
          </p>
        </div>
        {loading ? <span className="text-xs text-text-muted">Loading...</span> : null}
      </div>

      <div className="mt-3 max-h-72 space-y-2 overflow-y-auto rounded-xl border border-border-soft bg-surface-muted p-3">
        {messages.length === 0 ? (
          <p className="py-6 text-center text-sm text-text-muted">No chat yet.</p>
        ) : (
          messages.map((item) => {
            const isCoach = item.sender_role === "coach";
            return (
              <div
                key={item.id}
                className={`rounded-lg px-3 py-2 ${
                  isCoach ? "border border-primary/40 bg-primary/10" : "bg-surface"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-bold ${isCoach ? "text-primary" : "text-text-muted"}`}>
                    {item.display_name || (isCoach ? "Coach" : "Member")}
                  </span>
                  <button
                    type="button"
                    onClick={() => void remove(item.id)}
                    className="ml-auto text-[11px] font-medium text-text-muted hover:text-red-300"
                  >
                    Delete
                  </button>
                </div>
                <p className="mt-1 text-sm text-text-primary">{item.message}</p>
              </div>
            );
          })
        )}
      </div>

      {error ? <p className="mt-2 text-sm text-red-300">{error}</p> : null}

      <div className="mt-3 flex flex-wrap gap-2">
        {["100", "Strong", "Lets go"].map((reaction) => (
          <button
            key={reaction}
            type="button"
            onClick={() => void send(reaction, "reaction")}
            disabled={sending}
            className="rounded-full border border-border-soft px-3 py-1.5 text-xs font-semibold text-text-secondary transition hover:text-text-primary disabled:opacity-50"
          >
            {reaction}
          </button>
        ))}
      </div>

      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send(message);
        }}
      >
        <input
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          disabled={sending}
          placeholder="Message live chat"
          className="min-w-0 flex-1 rounded-xl border border-border-soft bg-surface px-4 py-2.5 text-sm text-text-primary outline-none transition placeholder:text-text-muted focus:border-primary disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={sending || !message.trim()}
          className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </div>
  );
}

function CoachCallsPanel({
  coach,
  onSaved,
}: {
  coach: { id: string };
  onSaved: (updated: CoachProfile) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [bookingUrl, setBookingUrl] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetchCoachProfile()
      .then(({ coach: p }) => {
        if (cancelled) return;
        setEnabled(!!p.calls_enabled);
        setBookingUrl(p.calls_booking_url ?? "");
        setNote(p.calls_note ?? "");
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [coach.id]);

  const trimmedUrl = bookingUrl.trim();
  const missingUrl = enabled && trimmedUrl.length === 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await updateCoachProfile({
        calls_enabled: enabled,
        calls_booking_url: trimmedUrl,
        calls_note: note.trim(),
      });
      onSaved(updated);
      setBookingUrl(updated.calls_booking_url ?? "");
      setNote(updated.calls_note ?? "");
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save calls setup.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-6">
        <h1
          className="text-2xl font-bold text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Calls
        </h1>
        <p className="mt-1 text-sm text-text-secondary">
          Drop in your booking link and clients can schedule calls with you. Use any tool
          you already have — Calendly, Cal.com, Zoom, Google Meet, etc.
        </p>
      </div>

      {loading ? (
        <p className="text-text-muted">Loading…</p>
      ) : (
        <div className="space-y-4">
          <CoachLiveControl />

          <form onSubmit={submit} className="space-y-4">
            <ToggleField
              label="Offer calls to clients"
              hint="When on, your booking link and note are ready to show clients."
              checked={enabled}
              onChange={setEnabled}
            />

            <section className="rounded-xl border border-border-soft bg-surface p-5">
              <label className="block text-xs font-medium text-text-secondary">
                Booking link
                <input
                  value={bookingUrl}
                  onChange={(e) => setBookingUrl(e.target.value)}
                  inputMode="url"
                  autoComplete="off"
                  placeholder="calendly.com/yourname/30min"
                  className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>
              {missingUrl ? (
                <p className="mt-2 text-xs text-amber-400">
                  Add a booking link so clients have somewhere to schedule.
                </p>
              ) : trimmedUrl ? (
                <a
                  href={trimmedUrl.startsWith("http") ? trimmedUrl : `https://${trimmedUrl}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                >
                  Test link →
                </a>
              ) : (
                <p className="mt-2 text-xs text-text-muted">
                  Paste any scheduling or meeting link. We&apos;ll add{" "}
                  <code className="font-mono">https://</code> if you leave it off.
                </p>
              )}

              <label className="mt-5 block text-xs font-medium text-text-secondary">
                Cadence / note
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={280}
                  placeholder="Weekly 30-min check-in call"
                  className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary"
                />
              </label>
              <p className="mt-1.5 text-xs text-text-muted">
                A short line clients see next to the link, e.g. how often you meet.
              </p>
            </section>

            {error ? (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                {error}
              </div>
            ) : null}

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={saving}
                className="rounded-full bg-primary px-6 py-2.5 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save"}
              </button>
              {saved ? (
                <span className="text-sm font-medium text-primary">Saved ✓</span>
              ) : null}
            </div>
          </form>
        </div>
      )}
    </div>
  );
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
  creator?: LinkedCreatorProfile | null;
  clientCount: number;
  activeCount: number;
  onSaved: (updated: CoachProfile) => void;
};

function applyCreatorFallbacks(
  coach: CoachSettingsCoach,
  creator: LinkedCreatorProfile | null | undefined,
): {
  name: string;
  brandName: string;
  handle: string;
  bio: string;
  pitch: string;
  photoUrl: string | null;
} {
  return {
    name: coachField(coach.name) || coachField(creator?.display_name) || "",
    brandName: coachField(coach.brand_name) || coachField(creator?.display_name) || "",
    handle:
      coachField(coach.handle).replace(/^@/, "") ||
      coachField(creator?.handle).replace(/^@/, "") ||
      "",
    bio: coachField(coach.bio) || coachField(creator?.bio) || "",
    pitch: coachField(coach.pitch) || coachField(creator?.tagline) || "",
    photoUrl: coachField(coach.photo_url) || coachField(creator?.avatar_url) || null,
  };
}

function CoachSettingsPanel({
  coach,
  creator = null,
  clientCount,
  activeCount,
  onSaved,
}: CoachSettingsPanelProps) {
  const fallbacks = applyCreatorFallbacks(coach, creator);
  const [name, setName] = useState(fallbacks.name);
  const [brandName, setBrandName] = useState(fallbacks.brandName);
  const [handle, setHandle] = useState(fallbacks.handle);
  const [email, setEmail] = useState(coachField(coach.email));
  const [bio, setBio] = useState(fallbacks.bio);
  const [pitch, setPitch] = useState(fallbacks.pitch);
  const [photoUrl, setPhotoUrl] = useState<string | null>(fallbacks.photoUrl);
  const [onboarding, setOnboarding] = useState<CoachOnboardingData | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetchCoachOnboarding()
      .then((res) => {
        if (!cancelled) setOnboarding(res.onboarding);
      })
      .catch(() => {
        if (!cancelled) setOnboarding(null);
      });
    return () => {
      cancelled = true;
    };
  }, [coach.id]);

  const previewSpecialty =
    onboarding?.coach_public_profile?.training_specialties?.[0] ??
    onboarding?.specialties?.[0] ??
    null;

  const onPickAvatar = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    try {
      setCropFile(await normalizeImageFile(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open photo.");
    }
  };

  const onCropConfirm = async (cropped: File) => {
    setAvatarBusy(true);
    setError(null);
    try {
      const updated = await uploadCoachAvatar(cropped);
      setPhotoUrl(updated.photo_url ?? null);
      onSaved(updated);
      setCropFile(null);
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
      <form onSubmit={submit} className="space-y-4">
        {/* Shareable link-in-bio storefront URL */}
        <CoachShareLink handle={coachField(coach.handle)} />

        {/* Avatar + stats */}
        <section className="rounded-xl border border-border-soft bg-surface p-5">
          <div className="flex items-center gap-5">
            <div className="relative">
              <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-primary-soft text-xl font-bold text-primary-soft-text">
                {photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photoUrl} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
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
                  accept="image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif"
                  onChange={(e) => void onPickAvatar(e)}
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

        <section className="rounded-xl border border-border-soft bg-surface p-5">
          <h2 className="text-sm font-semibold text-text-primary">Profile</h2>
          <p className="mt-1 text-sm text-text-muted">
            This is how you show up to clients in the app.
            {creator ? (
              <span className="mt-1 block text-text-secondary">
                Prefilled from your FitFo creator profile (@{creator.handle ?? "creator"}).
              </span>
            ) : null}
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

        {onboarding ? (
          <OnboardingSummary
            handle={coachField(coach.handle)}
            onboarding={onboarding}
            onChange={setOnboarding}
          />
        ) : null}

        <CoachPresalePanel coachId={coach.id} onSaved={onSaved} />

        <CoachDuoPanel coach={coach} />

        <section className="rounded-xl border border-border-soft bg-surface p-5">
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
        <CoachingClientPreview
          name={name}
          brandName={brandName}
          handle={handle}
          bio={bio}
          pitch={pitch}
          photoUrl={photoUrl}
          specialty={previewSpecialty}
          socialRaw={null}
        />
      </div>

      {cropFile ? (
        <AvatarCropper
          file={cropFile}
          busy={avatarBusy}
          onCancel={() => setCropFile(null)}
          onConfirm={(cropped) => void onCropConfirm(cropped)}
        />
      ) : null}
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

/** ISO 8601 → the `YYYY-MM-DDTHH:mm` value a <input type="datetime-local"> wants (local tz). */
function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

/**
 * 2-on-1 / community page builder. Lets a coach fetch the current coaches, pick
 * who they're running the community with, and publish it to their presale page —
 * no code. Presentational only: same plan, price, and checkout.
 */
function duoSnapshotFromCoach(c: PublicCoachListItem): DuoCoachConfig {
  return {
    name: c.brand_name || c.name || c.handle || "Coach",
    handle: undefined,
    photoUrl: c.avatar_url || undefined,
    specialty: c.specialty || undefined,
    coachId: c.id,
  };
}

function CoachDuoPanel({ coach }: { coach: CoachSettingsCoach }) {
  const [roster, setRoster] = useState<PublicCoachListItem[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [layout, setLayout] = useState<"equal" | "lead">("equal");
  const [tagline, setTagline] = useState("");
  const [partners, setPartners] = useState<DuoCoachConfig[]>([]);
  const [partnerOf, setPartnerOf] = useState<CommunityMembership | null>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([fetchPublicCoaches(), fetchMyStorefrontDuo()])
      .then(([coaches, my]) => {
        if (cancelled) return;
        setRoster(coaches.filter((c) => c.id !== coach.id));
        setPartnerOf(my.partnerOf);
        const duo = my.duo;
        if (duo) {
          setEnabled(duo.enabled !== false);
          setLayout(duo.layout === "lead" ? "lead" : "equal");
          setTagline(duo.tagline ?? "");
          setPartners((duo.coaches ?? []).filter((c) => c.coachId !== coach.id));
        }
      })
      .catch((err) =>
        !cancelled &&
        setError(err instanceof Error ? err.message : "Could not load coaches."),
      )
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [coach.id]);

  const selectedIds = new Set(partners.map((p) => p.coachId).filter(Boolean));

  const togglePartner = (c: PublicCoachListItem) => {
    setSaved(false);
    setPartners((prev) =>
      selectedIds.has(c.id)
        ? prev.filter((p) => p.coachId !== c.id)
        : [...prev, duoSnapshotFromCoach(c)],
    );
  };

  const filtered = roster.filter((c) => {
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (
      (c.brand_name || "").toLowerCase().includes(q) ||
      (c.name || "").toLowerCase().includes(q) ||
      (c.handle || "").toLowerCase().includes(q)
    );
  });

  const ownerSnapshot: DuoCoachConfig = {
    name: coach.brand_name || coach.name || coach.handle || "You",
    photoUrl: coach.photo_url || undefined,
    coachId: coach.id,
  };

  const canSave = !enabled || partners.length >= 1;

  const save = async () => {
    if (busy || !canSave) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const coaches =
        layout === "equal" ? [ownerSnapshot, ...partners] : [...partners];
      const config: StorefrontDuoConfig = {
        enabled,
        layout,
        tagline: tagline.trim() || null,
        coaches,
      };
      await saveMyStorefrontDuo(config);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  };

  const names = [
    (coach.brand_name || coach.name || "You").split(/\s+/)[0],
    ...partners.map((p) => p.name.split(/\s+/)[0]),
  ];
  const previewName =
    names.length <= 2
      ? names.join(" & ")
      : `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;

  // When this coach is a partner in someone else's community, the owner runs the
  // page — show it read-only here instead of the (owner-only) builder.
  if (!enabled && partnerOf) {
    const ownerName = partnerOf.owner_name || "another coach";
    const communityName = partnerOf.community_name || "a community";
    return (
      <section className="rounded-xl border border-border-soft bg-surface p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
              <Users size={15} className="text-primary" />
              Community / 2-on-1 page
            </h2>
            <p className="mt-1 text-sm text-text-muted">
              You&apos;re part of {ownerName}&apos;s community:{" "}
              <span className="font-semibold text-text-primary">{communityName}</span>.
              Your page mirrors it, and waitlist signups are shared.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-3 py-1 text-xs font-semibold text-primary">
            <Check size={13} strokeWidth={3} /> Active
          </span>
        </div>
        <p className="mt-3 text-xs text-text-muted">
          {ownerName} manages this community page. Ask them to update the lineup or
          turn it off.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-border-soft bg-surface p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
            <Users size={15} className="text-primary" />
            Community / 2-on-1 page
          </h2>
          <p className="mt-1 text-sm text-text-muted">
            {enabled
              ? `Your page is presented as a community: ${previewName}.`
              : "Run your page with other coaches — shown together, one plan."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEnabled((v) => !v);
            setSaved(false);
          }}
          aria-pressed={enabled}
          aria-label="Toggle community page"
          className={`relative h-7 w-12 shrink-0 rounded-full transition ${
            enabled ? "bg-primary" : "border border-border-soft bg-surface-muted"
          }`}
        >
          <span
            className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${
              enabled ? "left-6" : "left-1"
            }`}
          />
        </button>
      </div>

      {enabled ? (
        <div className="mt-4 space-y-4">
          {/* Layout */}
          <div>
            <p className="text-xs font-medium text-text-secondary">Layout</p>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(
                [
                  { id: "equal", title: "Equal co-hosts", desc: "Both shown together, combined name" },
                  { id: "lead", title: "I'm the main coach", desc: "You're the big photo, partners as accents" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setLayout(opt.id);
                    setSaved(false);
                  }}
                  className={`rounded-xl border p-3 text-left transition ${
                    layout === opt.id
                      ? "border-primary bg-primary/10"
                      : "border-border-soft bg-surface-muted hover:border-border"
                  }`}
                >
                  <span className="block text-sm font-semibold text-text-primary">
                    {opt.title}
                  </span>
                  <span className="mt-0.5 block text-xs text-text-muted">{opt.desc}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Tagline */}
          <label className="block text-xs font-medium text-text-secondary">
            Tagline (optional)
            <input
              value={tagline}
              onChange={(e) => {
                setTagline(e.target.value);
                setSaved(false);
              }}
              placeholder="One community, two coaches, all in the FitFo app."
              className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-sm text-text-primary outline-none transition focus:border-primary"
            />
          </label>

          {/* Coach picker */}
          <div>
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-text-secondary">
                Coaches in this community{partners.length ? ` · ${partners.length} selected` : ""}
              </p>
            </div>
            <div className="mt-2 flex items-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3">
              <Search size={14} className="text-text-muted" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search coaches…"
                className="w-full bg-transparent py-2.5 text-sm text-text-primary outline-none placeholder:text-text-muted"
              />
            </div>

            {loading ? (
              <p className="mt-3 text-sm text-text-muted">Loading coaches…</p>
            ) : filtered.length === 0 ? (
              <p className="mt-3 text-sm text-text-muted">No other coaches found.</p>
            ) : (
              <div className="mt-2 max-h-72 space-y-1.5 overflow-y-auto pr-1">
                {filtered.map((c) => {
                  const active = selectedIds.has(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => togglePartner(c)}
                      className={`flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition ${
                        active
                          ? "border-primary bg-primary/10"
                          : "border-border-soft bg-surface-muted hover:border-border"
                      }`}
                    >
                      <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded-full bg-surface ring-1 ring-border-soft">
                        {c.avatar_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={c.avatar_url}
                            alt={c.brand_name || c.name || ""}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <span className="flex h-full w-full items-center justify-center text-sm font-bold text-text-muted">
                            {(c.brand_name || c.name || "?").charAt(0).toUpperCase()}
                          </span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-text-primary">
                          {c.brand_name || c.name}
                        </span>
                        <span className="block truncate text-xs text-text-muted">
                          {c.handle ? `@${c.handle}` : c.specialty || ""}
                        </span>
                      </span>
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                          active ? "bg-primary text-black" : "border border-border-soft text-text-muted"
                        }`}
                      >
                        {active ? <Check size={13} strokeWidth={3} /> : <UserPlus size={13} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {!canSave ? (
            <p className="text-xs text-amber-400">Pick at least one other coach.</p>
          ) : null}
        </div>
      ) : null}

      {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}

      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={busy || loading || !canSave}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save community page"}
        </button>
        {saved ? (
          <span className="inline-flex items-center gap-1.5 text-sm text-primary">
            <Check size={14} /> Saved
          </span>
        ) : null}
      </div>
    </section>
  );
}

/**
 * Presale controls + captured leads, self-served from the coach's Profile tab.
 * Toggle presale on/off and (optionally) set a launch/charge date:
 *  - date set    → storefront runs card-reserve checkout (auto-charged on the date)
 *  - no date     → storefront collects phone numbers (waitlist)
 * Leads come from GET /coaching/me/presale (same data the admin panel shows).
 */
function CoachPresalePanel({
  coachId,
  onSaved,
}: {
  coachId: string;
  onSaved: (coach: CoachProfile) => void;
}) {
  const [data, setData] = useState<MyPresale | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [launchInput, setLaunchInput] = useState("");
  const [copied, setCopied] = useState(false);
  const [deletingLeadId, setDeletingLeadId] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    fetchMyPresale()
      .then((res) => {
        setData(res);
        setLaunchInput(toLocalInput(res.launch_at));
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Could not load presale."),
      )
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load, coachId]);

  const enabled = data?.presale_enabled ?? false;

  const toggle = async () => {
    if (busy || !data) return;
    setBusy(true);
    setError(null);
    try {
      const next = !enabled;
      const updated = await updateCoachProfile({ presale_enabled: next });
      onSaved(updated);
      setData((d) => (d ? { ...d, presale_enabled: next } : d));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update presale.");
    } finally {
      setBusy(false);
    }
  };

  const saveDate = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const iso = launchInput ? new Date(launchInput).toISOString() : "";
      const updated = await updateCoachProfile({ launch_at: iso });
      onSaved(updated);
      setData((d) => (d ? { ...d, launch_at: iso || null } : d));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save launch date.");
    } finally {
      setBusy(false);
    }
  };

  const copyNumbers = async () => {
    const nums = (data?.leads ?? [])
      .map((l) => l.phone)
      .filter(Boolean)
      .join("\n");
    if (!nums) return;
    try {
      await navigator.clipboard.writeText(nums);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked — no-op */
    }
  };

  const removeLead = async (leadId: string, name: string | null) => {
    const label = name?.trim() || "this person";
    if (!window.confirm(`Remove ${label} from your leads list?`)) return;
    setDeletingLeadId(leadId);
    setError(null);
    try {
      await deletePresaleLead(leadId);
      setData((current) => {
        if (!current) return current;
        const leads = current.leads.filter((l) => l.id !== leadId);
        return { ...current, leads, total: leads.length };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove lead.");
    } finally {
      setDeletingLeadId(null);
    }
  };

  const mode = !enabled
    ? "Off — your storefront sells coaching normally."
    : launchInput
      ? "Card reserve — clients save a card now and are auto-charged on launch day."
      : "Waitlist — clients leave their phone; you text them when you open.";

  return (
    <section className="rounded-xl border border-border-soft bg-surface p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
            <Megaphone size={15} className="text-primary" />
            Presale
          </h2>
          <p className="mt-1 text-sm text-text-muted">{mode}</p>
        </div>
        <button
          type="button"
          onClick={toggle}
          disabled={busy || loading}
          aria-pressed={enabled}
          aria-label="Toggle presale"
          className={`relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50 ${
            enabled ? "bg-primary" : "border border-border-soft bg-surface-muted"
          }`}
        >
          <span
            className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${
              enabled ? "left-6" : "left-1"
            }`}
          />
        </button>
      </div>

      {enabled ? (
        <div className="mt-4 rounded-lg border border-border-soft bg-surface-muted/40 p-4">
          <p className="text-xs font-medium text-text-secondary">
            Launch / charge date (optional)
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <input
              type="datetime-local"
              value={launchInput}
              onChange={(e) => setLaunchInput(e.target.value)}
              className="rounded-xl border border-border-soft bg-surface px-3 py-2 text-sm text-text-primary outline-none focus:border-primary"
            />
            <button
              type="button"
              onClick={saveDate}
              disabled={busy}
              className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
            >
              Save date
            </button>
            {launchInput ? (
              <button
                type="button"
                onClick={() => setLaunchInput("")}
                disabled={busy}
                className="text-xs text-text-muted underline"
              >
                Clear
              </button>
            ) : null}
          </div>
          <p className="mt-2 text-xs text-text-muted">
            Set a date to auto-charge reservations (card-on-file). Leave empty to
            just collect phone numbers.
          </p>
        </div>
      ) : null}

      <div className="mt-4">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Leads{data ? ` · ${data.total}` : ""}
          </p>
          {data && data.leads.length > 0 ? (
            <button
              type="button"
              onClick={copyNumbers}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-primary"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? "Copied" : "Copy numbers"}
            </button>
          ) : null}
        </div>

        {loading ? (
          <p className="mt-3 text-sm text-text-muted">Loading…</p>
        ) : !data || data.leads.length === 0 ? (
          <p className="mt-3 text-sm text-text-muted">
            No signups yet. Share your link to start collecting.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-lg border border-border-soft">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface-muted/50 text-[11px] uppercase tracking-wide text-text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Phone</th>
                  <th className="px-3 py-2 font-medium">Joined</th>
                  <th className="px-3 py-2 font-medium">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-soft">
                {data.leads.map((l) => (
                  <tr key={l.id}>
                    <td className="px-3 py-2 text-text-primary">{l.name || "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-text-secondary">
                      {l.phone}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-text-muted">
                      {relativeTime(l.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => void removeLead(l.id, l.name)}
                        disabled={deletingLeadId === l.id || busy}
                        aria-label={`Remove ${l.name || l.phone}`}
                        className="inline-flex rounded-lg p-1.5 text-text-muted transition hover:bg-surface-muted hover:text-red-400 disabled:opacity-50"
                      >
                        <X size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}
    </section>
  );
}

/**
 * Editable version of the public sales-page fields captured during onboarding.
 * Coaches can change price, promise, who-it's-for, experience badges, etc.
 * inline here (saved via /me/onboarding) instead of re-running the wizard.
 */
function OnboardingSummary({
  handle,
  onboarding,
  onChange,
}: {
  handle: string;
  onboarding: CoachOnboardingData;
  onChange: (next: CoachOnboardingData) => void;
}) {
  const pub = onboarding.coach_public_profile ?? undefined;
  const offers =
    onboarding.offers && onboarding.offers.length
      ? onboarding.offers
      : onboarding.coach_offer
        ? [onboarding.coach_offer]
        : [];
  const social = pub?.social_links ?? {};

  const [price, setPrice] = useState(() => {
    const cents = offers[0]?.price_cents;
    return cents && cents > 0 ? String(Math.round(cents / 100)) : "";
  });
  const [promise, setPromise] = useState(
    pub?.one_line_promise || onboarding.one_line_promise || "",
  );
  const [idealClient, setIdealClient] = useState(
    pub?.ideal_client || onboarding.who_you_help || "",
  );
  const [proofLine, setProofLine] = useState(pub?.proof_line || "");
  const [specialties, setSpecialties] = useState<string[]>(
    pub?.training_specialties?.filter(Boolean) ??
      onboarding.specialties?.filter(Boolean) ??
      [],
  );
  const [bestFor, setBestFor] = useState<string[]>(pub?.best_for?.filter(Boolean) ?? []);
  const [certifications, setCertifications] = useState<string[]>(
    pub?.certifications?.filter(Boolean) ?? [],
  );
  const [testimonials, setTestimonials] = useState<string[]>(
    pub?.testimonials?.filter(Boolean) ?? [],
  );
  const [yearsCoaching, setYearsCoaching] = useState(
    pub?.years_coaching != null ? String(pub.years_coaching) : "",
  );
  const [yearsTraining, setYearsTraining] = useState(
    pub?.years_training != null ? String(pub.years_training) : "",
  );
  const [clientsHelped, setClientsHelped] = useState(
    pub?.clients_helped != null ? String(pub.clients_helped) : "",
  );
  const [instagram, setInstagram] = useState(social.instagram_url ?? "");
  const [tiktok, setTiktok] = useState(social.tiktok_url ?? "");
  const [youtube, setYoutube] = useState(social.youtube_url ?? "");
  const [website, setWebsite] = useState(social.website_url ?? "");

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cleanHandle = handle.replace(/^@/, "").trim();

  const numOrNull = (v: string): number | null => {
    const trimmed = v.trim();
    const n = Number(trimmed);
    return trimmed && Number.isFinite(n) ? n : null;
  };
  const trimOrUndef = (v: string) => (v.trim() ? v.trim() : undefined);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const socialLinks: NonNullable<CoachPublicProfileData["social_links"]> = {};
      if (instagram.trim()) socialLinks.instagram_url = instagram.trim();
      if (tiktok.trim()) socialLinks.tiktok_url = tiktok.trim();
      if (youtube.trim()) socialLinks.youtube_url = youtube.trim();
      if (website.trim()) socialLinks.website_url = website.trim();

      const cleanSpecialties = specialties.map((s) => s.trim()).filter(Boolean);
      const cleanBestFor = bestFor.map((s) => s.trim()).filter(Boolean);
      const cleanCerts = certifications.map((s) => s.trim()).filter(Boolean);
      const cleanTestimonials = testimonials.map((s) => s.trim()).filter(Boolean);

      const nextPub: CoachPublicProfileData = {
        ...(pub ?? {}),
        one_line_promise: trimOrUndef(promise),
        ideal_client: trimOrUndef(idealClient),
        proof_line: trimOrUndef(proofLine),
        training_specialties: cleanSpecialties,
        best_for: cleanBestFor,
        certifications: cleanCerts,
        testimonials: cleanTestimonials,
        years_coaching: numOrNull(yearsCoaching),
        years_training: numOrNull(yearsTraining),
        clients_helped: numOrNull(clientsHelped),
        social_links: socialLinks,
      };

      const patch: CoachOnboardingUpdate = {
        coach_public_profile: nextPub,
        one_line_promise: trimOrUndef(promise),
        ideal_client: trimOrUndef(idealClient),
        specialties: cleanSpecialties,
        best_for: cleanBestFor,
        testimonials: cleanTestimonials,
      };

      const dollars = numOrNull(price);
      if (dollars != null && dollars > 0) {
        const priceCents = Math.round(dollars * 100);
        if (offers.length) {
          patch.offers = offers.map((o, i) =>
            i === 0 ? { ...o, price_cents: priceCents } : o,
          );
        } else {
          patch.coach_offer = {
            ...(onboarding.coach_offer ?? {}),
            price_cents: priceCents,
          };
        }
      }

      const res = await saveCoachOnboarding(patch);
      onChange(res.onboarding);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your sales page.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-xl border border-border-soft bg-surface p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-text-primary">Your sales page</h2>
        {cleanHandle ? (
          <a
            href={`/${cleanHandle}`}
            target="_blank"
            rel="noreferrer noopener"
            className="text-[12px] font-medium text-primary hover:underline"
          >
            View public page
          </a>
        ) : null}
      </div>
      <p className="mt-1 text-sm text-text-muted">
        This is what clients see on your public page. Edits save here — no need to
        re-run onboarding.
      </p>

      <div className="mt-5 flex flex-col gap-5">
        <Field label="Coaching price" hint="Per month, USD">
          <div className="flex w-full max-w-sm items-center gap-2 rounded-2xl border border-primary/30 bg-primary-soft/40 px-5 py-4 shadow-[0_8px_30px_rgba(255,90,20,0.08)] transition focus-within:border-primary/60 focus-within:shadow-[0_8px_30px_rgba(255,90,20,0.18)]">
            <span
              className="text-3xl font-bold leading-none text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              $
            </span>
            <input
              value={price}
              onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ""))}
              inputMode="decimal"
              placeholder="200"
              className="min-w-0 flex-1 bg-transparent text-4xl font-bold leading-none tracking-tight text-text-primary outline-none placeholder:text-text-muted/40"
              style={{ fontFamily: "var(--font-display)" }}
            />
            <span className="shrink-0 self-end pb-1 text-sm font-medium text-text-muted">
              / month
            </span>
          </div>
        </Field>

        <Field label="One-line promise" hint="The headline result">
          <input
            value={promise}
            onChange={(e) => setPromise(e.target.value)}
            placeholder="I'm going to get you fit."
            maxLength={120}
            className={inputCls}
          />
        </Field>

        <Field label="Who it's for">
          <input
            value={idealClient}
            onChange={(e) => setIdealClient(e.target.value)}
            placeholder="Intermediate lifters who want to add size."
            className={inputCls}
          />
        </Field>

        <Field label="Proof" hint="One credibility line">
          <input
            value={proofLine}
            onChange={(e) => setProofLine(e.target.value)}
            placeholder="Helped 50+ lifters add 20lbs to their bench."
            className={inputCls}
          />
        </Field>

        <Field label="Best for" hint="Who thrives with you">
          <TagInput
            items={bestFor}
            onChange={setBestFor}
            placeholder="Intermediate lifters"
          />
        </Field>

        <Field label="Specialties">
          <TagInput
            items={specialties}
            onChange={setSpecialties}
            placeholder="Hypertrophy"
          />
        </Field>

        <Field label="Experience" hint="Shown as badges">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="text-[12px] text-text-muted">
              Years coaching
              <input
                value={yearsCoaching}
                onChange={(e) => setYearsCoaching(e.target.value.replace(/[^0-9]/g, ""))}
                inputMode="numeric"
                placeholder="2"
                className={`${inputCls} mt-1`}
              />
            </label>
            <label className="text-[12px] text-text-muted">
              Years training
              <input
                value={yearsTraining}
                onChange={(e) => setYearsTraining(e.target.value.replace(/[^0-9]/g, ""))}
                inputMode="numeric"
                placeholder="10"
                className={`${inputCls} mt-1`}
              />
            </label>
            <label className="text-[12px] text-text-muted">
              Clients helped
              <input
                value={clientsHelped}
                onChange={(e) => setClientsHelped(e.target.value.replace(/[^0-9]/g, ""))}
                inputMode="numeric"
                placeholder="25"
                className={`${inputCls} mt-1`}
              />
            </label>
          </div>
        </Field>

        <Field label="Certifications">
          <TagInput
            items={certifications}
            onChange={setCertifications}
            placeholder="NASM CPT"
          />
        </Field>

        <Field label="Testimonials" hint="One quote per line">
          <TextList
            items={testimonials}
            onChange={setTestimonials}
            placeholder="“Best coach I've ever had.”"
          />
        </Field>

        <Field label="Links">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              value={instagram}
              onChange={(e) => setInstagram(e.target.value)}
              placeholder="Instagram URL"
              className={inputCls}
            />
            <input
              value={tiktok}
              onChange={(e) => setTiktok(e.target.value)}
              placeholder="TikTok URL"
              className={inputCls}
            />
            <input
              value={youtube}
              onChange={(e) => setYoutube(e.target.value)}
              placeholder="YouTube URL"
              className={inputCls}
            />
            <input
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="Website URL"
              className={inputCls}
            />
          </div>
        </Field>

        {error ? <p className="text-sm text-red-400">{error}</p> : null}

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save sales page"}
          </button>
          {saved ? <span className="text-sm text-primary">Saved</span> : null}
        </div>
      </div>
    </section>
  );
}
