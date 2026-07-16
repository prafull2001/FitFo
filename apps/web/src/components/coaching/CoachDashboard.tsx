"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Bell,
  Brain,
  Camera,
  Check,
  Clock,
  Copy,
  Dumbbell,
  Info,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  Pencil,
  Phone,
  Search,
  Tag,
  Trash2,
  UserRound,
  Users,
  Video,
  X,
  type LucideIcon,
} from "lucide-react";

import { CoachingClientPreview, buildCoachSettingsPreviewInput, type SalesPagePreviewDraft } from "./CoachingClientPreview";
import { AddClientModal } from "./AddClientModal";
import { ImportClientsWizard } from "./ImportClientsWizard";
import { CoachCommunityDuoPanel, type DuoPanelCoach } from "./CoachCommunityDuoPanel";
import { CoachLoginScreen } from "./CoachLoginScreen";
import { PersonalWelcomeCard } from "./PersonalWelcomeCard";
import { findRosterClientMatch, applyWelcomeSentToClients } from "@/lib/coachPersonalWelcome";
import { inactivityReasonLabel, inactivityReasonsForClient } from "@/lib/coachClientActivity";
import {
  buildClientWorkoutActivity,
  resolveClientWorkoutDetail,
  workoutsThisWeekCount,
} from "@/lib/coachClientWorkouts";
import { ClientIntakePanel } from "./ClientIntakePanel";
import { ClientDietPanel } from "./ClientDietPanel";
import { ClientOutreachPanel } from "./ClientOutreachPanel";
import { ClientWorkoutLogDetail, WorkoutListRow } from "./ClientWorkoutLogDetail";

import {
  CoachingApiError,
  clearCoachToken,
  coachLogin,
  fetchClientDeepDive,
  fetchCoachOnboarding,
  fetchCoachLiveChat,
  getCreatorBrain,
  fetchCoachLiveSessions,
  fetchCohort,
  sendAutoWelcome,
  fetchCurrentCoachLive,
  getCoachToken,
  syncCoachSessionCookie,
  deleteCoachLiveChat,
  deletePresaleLead,
  fetchCoachLiveChatMutes,
  muteCoachLiveChatParticipant,
  unmuteCoachLiveChatParticipant,
  endCoachLive,
  joinCoachLiveAsHost,
  markCoachNotificationsRead,
  saveCoachOnboarding,
  sendCoachLiveChat,
  startCoachLive,
  updateClientSettings,
  updateCoachLiveSession,
  updateCoachPassword,
  updateCoachProfile,
  uploadCoachAvatar,
  uploadCoachVsl,
  clearCoachVsl,
  removeCoachClient,
  type CoachLiveChatMessage,
  type CoachLiveMuteDuration,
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
  type CohortOverview,
  type ProgramWeek,
} from "@/lib/coachingApi";
import { webLiveEncoderConfig, type LiveVideoQuality } from "@/lib/agoraLiveVideo";
import {
  acquireCoachLiveTracks,
  coachLiveSetupStageLabel,
  logCoachLiveSetup,
  playCoachLivePreview,
  preloadAgoraRtc,
  toCoachLiveSetupError,
  type CoachLiveSetupErrorInfo,
  type CoachLiveSetupStage,
} from "@/lib/agoraCoachLive";
import { CoachMessagesPanel } from "./CoachMessagesPanel";
import { CoachOnboarding } from "./CoachOnboarding";
import { CoachOverviewPanel } from "./CoachOverviewPanel";
import { LaunchCalendarPanel } from "./LaunchCalendarPanel";
import { CreatorBrainPanel } from "./CreatorBrainPanel";
import { ProgramsPanel } from "./ProgramsPanel";
import { CoachShareLink } from "./CoachShareLink";
import { AvatarCropper } from "./AvatarCropper";
import { Field, TagInput, ToggleField, inputCls } from "./coachOnboardingUi";
import { normalizeImageFile } from "@/lib/normalizeImageFile";
import { liveChatAuthorLabel } from "@/lib/liveChatDisplay";
import { LAUNCH_PIPELINE_META } from "@/lib/coaching2on1Launch";

type View = "overview" | "clients" | "programs" | "messages" | "calls" | "brain" | "settings";

const VIEW_KEYS: View[] = [
  "overview",
  "clients",
  "programs",
  "messages",
  "calls",
  "brain",
  "settings",
];

/** Active section from the URL hash (e.g. /coaching/dashboard#programs). */
function viewFromHash(): View | null {
  if (typeof window === "undefined") return null;
  const raw = window.location.hash.replace(/^#/, "");
  return (VIEW_KEYS as string[]).includes(raw) ? (raw as View) : null;
}

const CLIENTS_PAGE_SIZE = 25;

function clientLabel(c: { preferred_name?: string | null; name?: string | null }): string {
  return c.preferred_name || c.name || "Unnamed";
}

function sortClientsByLastActivity(clients: CohortClient[]): CohortClient[] {
  return [...clients].sort((a, b) => {
    const left = a.last_activity_at ?? "";
    const right = b.last_activity_at ?? "";
    if (left !== right) return right.localeCompare(left);
    return clientLabel(a).localeCompare(clientLabel(b));
  });
}

function clearClientMessageUnread<T extends CohortClient>(client: T): T {
  return {
    ...client,
    unread_message_count: 0,
    pending_message_preview: null,
    pending_message_at: null,
  };
}

function mapClientMessageUnreadCleared<T extends CohortClient>(
  clients: T[],
  clientId: string,
): T[] {
  return clients.map((client) =>
    client.id === clientId ? clearClientMessageUnread(client) : client,
  );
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

function coachField(v: unknown): string {
  if (v == null) return "";
  const s = String(v);
  return s === "—" ? "" : s;
}

type AuthPhase = "checking" | "signed_in" | "signed_out" | "restore_failed";

export function CoachDashboard() {
  const [authPhase, setAuthPhase] = useState<AuthPhase>("checking");
  const [overview, setOverview] = useState<CohortOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMoreClients, setLoadingMoreClients] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [selected, setSelected] = useState<CohortClient | null>(null);
  const [selectedLead, setSelectedLead] = useState<CohortLead | null>(null);
  const [fullRosterClients, setFullRosterClients] = useState<CohortClient[] | null>(null);
  const [view, setView] = useState<View>("overview");
  const [search, setSearch] = useState("");
  const [navOpen, setNavOpen] = useState(false);
  const [creatorBrainEnabled, setCreatorBrainEnabled] = useState(false);

  // Restore the active section from the URL hash so a reload doesn't dump the
  // coach back on Overview (state starts as "overview" for SSR hydration).
  useLayoutEffect(() => {
    const fromHash = viewFromHash();
    if (fromHash) setView(fromHash);
    const onHashChange = () => {
      const next = viewFromHash();
      if (next) setView(next);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  // Mirror the active section into the hash so reloads land on the same view.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const target = view === "overview" ? "" : `#${view}`;
    if (window.location.hash === target) return;
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}${target}`,
    );
  }, [view]);

  useEffect(() => {
    if (overview?.stats?.creator_brain_enabled || overview?.stats?.launch) {
      setCreatorBrainEnabled(true);
    }
  }, [overview?.stats?.creator_brain_enabled, overview?.stats?.launch]);

  const creatorBrainCoachId = overview?.coach?.id ? String(overview.coach.id) : null;
  useEffect(() => {
    if (!creatorBrainCoachId || overview?.stats?.creator_brain_enabled || overview?.stats?.launch) return;
    let cancelled = false;
    // Fallback when cohort stats predate the API flag (older deploys).
    void getCreatorBrain()
      .then((res) => {
        if (!cancelled) setCreatorBrainEnabled(Boolean(res.enabled));
      })
      .catch((e) => {
        console.warn("[creator-brain] availability check failed:", e);
      });
    return () => {
      cancelled = true;
    };
  }, [creatorBrainCoachId, overview?.stats?.creator_brain_enabled, overview?.stats?.launch]);
  const [justOnboarded, setJustOnboarded] = useState(false);
  const [showAddClient, setShowAddClient] = useState(false);
  const [showImportClients, setShowImportClients] = useState(false);
  const [programClientId, setProgramClientId] = useState<string | null>(null);
  const [programReviewClientId, setProgramReviewClientId] = useState<string | null>(null);
  const [messageClientId, setMessageClientId] = useState<string | null>(null);
  const [messageHighlightId, setMessageHighlightId] = useState<string | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profileInitialTab, setProfileInitialTab] = useState<ProfileTab>("intake");

  const openClientProfile = useCallback(
    async (clientId: string, tab: ProfileTab = "intake") => {
      let match = overview?.clients.find((c) => c.id === clientId) ?? null;
      if (!match) {
        try {
          const deep = await fetchClientDeepDive(clientId);
          const snapshot = deep.client;
          match =
            findRosterClientMatch(overview?.clients ?? [], {
              id: snapshot.id,
              profile_id: typeof snapshot.profile_id === "string" ? snapshot.profile_id : null,
              email: typeof snapshot.email === "string" ? snapshot.email : null,
              phone: typeof snapshot.phone === "string" ? snapshot.phone : null,
              preferred_name: snapshot.preferred_name ?? null,
              name: snapshot.name ?? null,
            }) ??
            (snapshot as unknown as CohortClient);
        } catch {
          return false;
        }
      }
      if (!match) return false;
      setProfileInitialTab(tab);
      setSelectedLead(null);
      setSelected(match);
      setView("overview");
      return true;
    },
    [overview?.clients],
  );

  const openPlanReview = useCallback((clientId: string) => {
    const id = clientId.trim();
    if (!id) return;
    setSelected(null);
    setSelectedLead(null);
    setProfileInitialTab("intake");
    setProgramReviewClientId(id);
    setView("programs");
  }, []);

  const load = useCallback(async (mode: "initial" | "refresh" = "initial") => {
    if (mode === "refresh") {
      setLoading(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const fastLoad = mode === "initial";
      const data = await fetchCohort({
        limit: CLIENTS_PAGE_SIZE,
        offset: 0,
        ...(fastLoad ? { with_leads: false } : {}),
      });
      setOverview(data);
      setFullRosterClients(null);
      if (fastLoad) {
        void fetchCohort({ limit: CLIENTS_PAGE_SIZE, offset: 0, with_leads: true })
          .then((withLeads) => {
            setOverview((prev) =>
              prev
                ? {
                    ...prev,
                    leads: withLeads.leads,
                    stats: {
                      ...prev.stats,
                      leads: withLeads.stats.leads,
                      ...(withLeads.stats.launch ? { launch: withLeads.stats.launch } : {}),
                    },
                  }
                : withLeads,
            );
          })
          .catch(() => undefined);
      }
      void sendAutoWelcome()
        .then((welcomeResult) => {
          if (welcomeResult.sent <= 0) return;
          setOverview((prev) =>
            prev
              ? {
                  ...prev,
                  clients: applyWelcomeSentToClients(prev.clients, welcomeResult.client_ids),
                }
              : prev,
          );
        })
        .catch(() => undefined);
    } catch (e) {
      if (e instanceof CoachingApiError && e.status === 401) {
        clearCoachToken();
      }
      throw e;
    } finally {
      setLoading(false);
    }
  }, []);

  const restoreSession = useCallback(async () => {
    setError(null);
    setLoading(true);

    const stored = getCoachToken();
    if (stored) {
      setAuthPhase("signed_in");
      syncCoachSessionCookie(stored);
    } else {
      setAuthPhase("checking");
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5_000);
        let sessionRes: Response;
        try {
          sessionRes = await fetch("/api/coaching/session", {
            credentials: "include",
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }
        const session = (await sessionRes.json()) as { authenticated?: boolean };
        if (!session.authenticated) {
          setAuthPhase("signed_out");
          setLoading(false);
          return;
        }
        setAuthPhase("signed_in");
      } catch {
        setAuthPhase("signed_out");
        setLoading(false);
        return;
      }
    }

    try {
      await load("initial");
    } catch (e) {
      if (e instanceof CoachingApiError && e.status === 401) {
        clearCoachToken();
        setAuthPhase("signed_out");
        setLoading(false);
        return;
      }
      setError(e instanceof Error ? e.message : "Failed to load dashboard.");
      setAuthPhase(getCoachToken() ? "restore_failed" : "signed_out");
      setLoading(false);
    }
  }, [load]);

  // Skip the black "Restoring…" screen when we already have a local token.
  useLayoutEffect(() => {
    if (getCoachToken()) {
      setAuthPhase("signed_in");
      setLoading(true);
    }
  }, []);

  const loadMoreClients = useCallback(async () => {
    if (loadingMoreClients || !overview?.clients_pagination?.has_more) return;
    setLoadingMoreClients(true);
    try {
      const page = await fetchCohort({
        limit: CLIENTS_PAGE_SIZE,
        offset: overview.clients.length,
        q: search.trim() || undefined,
      });
      setOverview((prev) => {
        if (!prev) return page;
        const seen = new Set(prev.clients.map((c) => c.id));
        const merged = [...prev.clients];
        for (const client of page.clients) {
          if (!seen.has(client.id)) merged.push(client);
        }
        return {
          ...page,
          clients: merged,
          clients_pagination: page.clients_pagination ?? prev.clients_pagination,
        };
      });
    } catch {
      /* keep current list */
    } finally {
      setLoadingMoreClients(false);
    }
  }, [loadingMoreClients, overview, search]);

  const loadAllClients = useCallback(async () => {
    if (fullRosterClients) return;
    if (!overview?.clients_pagination?.has_more) {
      setFullRosterClients(overview?.clients ?? []);
      return;
    }
    try {
      const full = await fetchCohort({ q: search.trim() || undefined });
      setFullRosterClients(full.clients);
    } catch {
      /* programs/messages fall back to the paginated slice */
    }
  }, [fullRosterClients, overview?.clients, overview?.clients_pagination?.has_more, search]);

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  useEffect(() => {
    if (view !== "programs" && view !== "messages") return;
    void loadAllClients();
  }, [view, loadAllClients]);

  useEffect(() => {
    if (!overview || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const viewParam = params.get("view")?.trim();
    const reviewClientId = params.get("review_client_id")?.trim();
    if (viewParam === "programs") {
      setSelected(null);
      setSelectedLead(null);
      setView("programs");
      if (reviewClientId) {
        setProgramReviewClientId(reviewClientId);
      }
    }
    const clientId = params.get("client_id")?.trim();
    if (!clientId) return;
    const tabParam = params.get("tab");
    const tab: ProfileTab =
      tabParam === "checkins" || tabParam === "check-ins"
        ? "checkins"
        : tabParam === "logs" || tabParam === "workouts"
          ? "logs"
          : "intake";
    void openClientProfile(clientId, tab);
  }, [overview, openClientProfile]);

  const submitLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password || signingIn) return;
    setSigningIn(true);
    setError(null);
    try {
      await coachLogin(email.trim(), password);
      setPassword("");
      await load();
      setAuthPhase("signed_in");
    } catch (err) {
      setError(
        err instanceof CoachingApiError && err.status === 401
          ? "Wrong email, username, or password."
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
    setAuthPhase("signed_out");
    setOverview(null);
    setFullRosterClients(null);
    setSelected(null);
    setSelectedLead(null);
  };

  const rosterForPrograms = fullRosterClients ?? overview?.clients ?? [];

  const openClient = useCallback((client: CohortClient) => {
    setSelectedLead(null);
    setSelected(client);
  }, []);

  const openLead = useCallback((lead: CohortLead) => {
    setSelected(null);
    setProfileInitialTab("intake");
    setSelectedLead(lead);
  }, []);

  const markClientMessageRead = useCallback((clientId: string) => {
    setOverview((prev) => {
      if (!prev) return prev;
      const cleared = prev.clients.find((client) => client.id === clientId);
      const clearedCount = cleared?.unread_message_count ?? 0;
      const nextUnread = Math.max(0, (prev.stats?.unread_messages ?? 0) - clearedCount);
      return {
        ...prev,
        clients: mapClientMessageUnreadCleared(prev.clients, clientId),
        stats: prev.stats
          ? {
              ...prev.stats,
              unread_messages: nextUnread,
            }
          : prev.stats,
      };
    });
    setFullRosterClients((prev) =>
      prev ? mapClientMessageUnreadCleared(prev, clientId) : prev,
    );
  }, []);

  const markPlanReviewCleared = useCallback(() => {
    setOverview((prev) => {
      if (!prev?.stats) return prev;
      return {
        ...prev,
        stats: {
          ...prev.stats,
          pending_programs: Math.max(0, (prev.stats.pending_programs ?? 0) - 1),
        },
      };
    });
  }, []);

  const markNutritionPlanCreated = useCallback(() => {
    setOverview((prev) => {
      if (!prev?.stats) return prev;
      return {
        ...prev,
        stats: {
          ...prev.stats,
          nutrition_plans_needed: Math.max(0, (prev.stats.nutrition_plans_needed ?? 0) - 1),
        },
      };
    });
  }, []);

  const openClientMessage = useCallback(
    (clientId: string, messageId?: string) => {
      markClientMessageRead(clientId);
      setMessageClientId(clientId);
      setMessageHighlightId(messageId ?? null);
      setSelected(null);
      setSelectedLead(null);
      setView("messages");
    },
    [markClientMessageRead],
  );

  const openClientProgramEdit = useCallback((clientId: string) => {
    const id = clientId.trim();
    if (!id) return;
    setProgramClientId(id);
    setSelected(null);
    setSelectedLead(null);
    setView("programs");
  }, []);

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
    const filtered = !search.trim()
      ? list
      : list.filter((c) =>
          `${clientLabel(c)} ${c.email ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()),
        );
    return sortClientsByLastActivity(filtered);
  }, [overview?.clients, search]);

  const clientCount = overview?.clients_pagination?.total ?? overview?.clients.length ?? 0;

  const linkedProfileIds = useMemo(() => {
    const ids = new Set<string>();
    for (const client of overview?.clients ?? []) {
      if (client.profile_id) ids.add(client.profile_id);
    }
    return ids;
  }, [overview?.clients]);

  // ── Email + password gate ──────────────────────────────────────────────
  if (authPhase === "checking") {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-border-soft border-t-primary" />
        <p className="text-sm text-text-muted">Checking session…</p>
      </main>
    );
  }

  if (authPhase === "restore_failed") {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-bg px-6 text-center">
        <p className="text-lg font-semibold text-text-primary">Couldn&apos;t restore your session</p>
        <p className="max-w-md text-sm text-text-secondary">
          {error || "The dashboard couldn't reconnect. Your login may still be saved — try again."}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => void restoreSession()}
            className="rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-black"
          >
            Try again
          </button>
          <button
            type="button"
            onClick={signOut}
            className="rounded-xl border border-border-soft px-5 py-2.5 text-sm font-semibold text-text-secondary"
          >
            Sign in again
          </button>
        </div>
      </main>
    );
  }

  if (authPhase === "signed_out") {
    return (
      <CoachLoginScreen
        email={email}
        password={password}
        signingIn={signingIn}
        error={error}
        onEmailChange={setEmail}
        onPasswordChange={setPassword}
        onSubmit={submitLogin}
      />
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
  const programsAttentionCount =
    (stats?.pending_programs ?? 0) + (stats?.nutrition_plans_needed ?? 0);

  type NavItem = { key: View; label: string; icon: typeof Users; count?: number };
  type NavSection = { id: string; label?: string; items: NavItem[] };

  const homeItems: NavItem[] = [
    { key: "overview", label: "Overview", icon: LayoutDashboard },
  ];
  const coachingItems: NavItem[] = [
    { key: "clients", label: "Clients", icon: Users, count: clientCount },
    {
      key: "programs",
      label: "Programs",
      icon: Dumbbell,
      count: programsAttentionCount,
    },
    {
      key: "messages",
      label: "Messages",
      icon: MessageSquare,
      count: stats?.unread_messages ?? 0,
    },
    { key: "calls", label: "Calls", icon: Video },
  ];
  const toolsItems: NavItem[] = [
    ...(creatorBrainEnabled
      ? ([{ key: "brain", label: "Brain", icon: Brain }] satisfies NavItem[])
      : []),
  ];
  const accountItems: NavItem[] = [
    { key: "settings", label: "Profile", icon: UserRound },
  ];

  const navSections: NavSection[] = [
    { id: "home", items: homeItems },
    { id: "coaching", label: "Coaching", items: coachingItems },
    { id: "tools", label: "Tools", items: toolsItems },
    { id: "account", label: "Account", items: accountItems },
  ].filter((section) => section.items.length > 0);

  const navLabels: Record<View, string> = {
    overview: "Overview",
    clients: "Clients",
    programs: "Programs",
    messages: "Messages",
    calls: "Calls",
    brain: "Brain",
    settings: "Profile",
  };

  const renderSidebar = ({ showClose }: { showClose: boolean }) => (
    <div className="flex h-full w-56 flex-col border-r border-border-soft bg-surface">
      <div className="flex items-center justify-between gap-2 px-4 pb-4 pt-5">
        <div className="flex min-w-0 items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/vector-no-bg.png"
            alt=""
            className="h-6 w-6 shrink-0 opacity-90"
          />
          <p
            className="truncate text-[15px] font-semibold text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
            title={coachName}
          >
            {coachName}
          </p>
        </div>
        {showClose ? (
          <button
            onClick={() => setNavOpen(false)}
            className="shrink-0 rounded-md p-1.5 text-text-muted hover:text-text-primary"
            aria-label="Close menu"
          >
            <X size={18} />
          </button>
        ) : null}
      </div>

      <nav className="flex flex-1 flex-col gap-5 overflow-y-auto px-3 pb-5">
        {navSections.map((section) => (
          <div key={section.id} className="space-y-1">
            {section.label ? (
              <p className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">
                {section.label}
              </p>
            ) : null}
            {section.items.map((item) => {
              const active = view === item.key;
              const Icon = item.icon;
              const count = item.count != null && item.count > 0 ? item.count : null;
              return (
                <button
                  key={item.key}
                  aria-label={count ? `${item.label}, ${count}` : item.label}
                  aria-current={active ? "page" : undefined}
                  onClick={() => {
                    setView(item.key);
                    setNavOpen(false);
                  }}
                  className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-[14px] font-medium transition ${
                    active
                      ? "bg-surface-muted text-text-primary"
                      : "text-text-muted hover:bg-surface-muted/50 hover:text-text-secondary"
                  }`}
                >
                  <Icon
                    size={18}
                    strokeWidth={active ? 2.25 : 1.75}
                    className={active ? "text-primary" : "text-text-muted"}
                  />
                  <span className="flex-1 truncate text-left">{item.label}</span>
                  {count != null ? (
                    <span className="text-[12px] tabular-nums text-text-muted">{count}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 bg-bg text-text-primary">
      {/* Desktop sidebar */}
      <aside className="hidden md:block">{renderSidebar({ showClose: false })}</aside>

      {/* Mobile drawer */}
      {navOpen ? (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setNavOpen(false)} />
          <div className="relative">{renderSidebar({ showClose: true })}</div>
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
                    placeholder="Search clients"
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
            <div className="flex items-center gap-1.5">
            <NotificationsBell
              items={overview?.notifications ?? []}
              unread={overview?.notifications_unread ?? 0}
              onViewClients={() => {
                setSelected(null);
                setSelectedLead(null);
                setView("clients");
              }}
              onOpenMessage={openClientMessage}
              onOpenClient={(clientId, tab = "checkins") => {
                void openClientProfile(clientId, tab);
              }}
              onOpenPlanReview={openPlanReview}
              onViewPrograms={() => {
                setSelected(null);
                setSelectedLead(null);
                setView("programs");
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

        <main className={`flex-1 py-5 ${view === "programs" ? "px-2 sm:px-4" : "px-4 sm:px-6"}`}>
          <div className={`mx-auto w-full ${view === "programs" || view === "brain" ? "max-w-none" : "max-w-6xl"}`}>
            {selected ? (
              <ClientProfileScreen
                client={selected}
                initialTab={profileInitialTab}
                onBack={() => {
                  setSelected(null);
                  setProfileInitialTab("intake");
                }}
                onBuildProgram={() => {
                  setProgramClientId(selected.id);
                  setSelected(null);
                  setProfileInitialTab("intake");
                  setView("programs");
                }}
                onDeleted={(clientId) => {
                  setSelected(null);
                  setProfileInitialTab("intake");
                  setOverview((prev) => {
                    if (!prev) return prev;
                    const clients = prev.clients.filter((c) => c.id !== clientId);
                    return {
                      ...prev,
                      clients,
                      clients_pagination: prev.clients_pagination
                        ? {
                            ...prev.clients_pagination,
                            total: Math.max(0, prev.clients_pagination.total - 1),
                          }
                        : prev.clients_pagination,
                      stats: {
                        ...prev.stats,
                        active_clients: Math.max(0, (prev.stats?.active_clients ?? 1) - 1),
                      },
                    };
                  });
                  setFullRosterClients((prev) =>
                    prev ? prev.filter((c) => c.id !== clientId) : prev,
                  );
                }}
              />
            ) : selectedLead ? (
              <LeadProfileScreen
                lead={selectedLead}
                onBack={() => setSelectedLead(null)}
                onDeleted={(leadId) => {
                  setSelectedLead(null);
                  setOverview((prev) => {
                    if (!prev) return prev;
                    const leads = (prev.leads || []).filter((l) => l.id !== leadId);
                    return {
                      ...prev,
                      leads,
                      stats: {
                        ...prev.stats,
                        leads: { total: leads.length },
                      },
                    };
                  });
                  void load("refresh");
                }}
              />
            ) : loading && !overview ? (
              <div className="flex flex-col items-center justify-center gap-3 py-24">
                <div className="h-8 w-8 animate-spin rounded-full border-2 border-border-soft border-t-primary" />
                <p className="text-sm text-text-muted">Loading your dashboard…</p>
              </div>
            ) : error ? (
              <p className="text-red-400">{error}</p>
            ) : !overview ? null : view === "overview" ? (
              <div className="space-y-4">
                <PersonalWelcomeCard clients={overview.clients} />
                {overview.launch_calendar ? (
                  <LaunchCalendarPanel
                    calendar={overview.launch_calendar}
                    onChange={(next) =>
                      setOverview((prev) =>
                        prev ? { ...prev, launch_calendar: next } : prev,
                      )
                    }
                  />
                ) : null}
                <CoachOverviewPanel
                  overview={overview}
                  stats={stats}
                  onPick={openClient}
                  onPickLead={openLead}
                  onViewAllClients={() => setView("clients")}
                />
              </div>
            ) : view === "clients" ? (
              <div className="space-y-4">
                <PersonalWelcomeCard clients={overview.clients} />
                <ClientOutreachPanel
                  clients={rosterForPrograms}
                  onSent={() => void load("refresh")}
                />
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
                  totalClients={clientCount}
                  onPick={openClient}
                  onOpenMessage={openClientMessage}
                  hasMoreClients={overview.clients_pagination?.has_more ?? false}
                  loadingMoreClients={loadingMoreClients}
                  onLoadMoreClients={() => void loadMoreClients()}
                />
              </div>
            ) : view === "programs" ? (
              <ProgramsPanel
                clients={rosterForPrograms}
                initialClientId={programClientId}
                initialReviewClientId={programReviewClientId}
                onInitialReviewHandled={() => setProgramReviewClientId(null)}
                onInitialClientHandled={() => setProgramClientId(null)}
                onPlanReviewResolved={markPlanReviewCleared}
                onNutritionPlanCreated={markNutritionPlanCreated}
                onOpenClientMessage={openClientMessage}
              />
            ) : view === "messages" ? (
              <CoachMessagesPanel
                clients={rosterForPrograms}
                onAddClient={() => setShowAddClient(true)}
                initialClientId={messageClientId}
                initialMessageId={messageHighlightId}
                onInitialMessageHandled={() => setMessageHighlightId(null)}
                onInitialClientHandled={() => setMessageClientId(null)}
                onClientUnreadCleared={markClientMessageRead}
                onOpenClientProgram={openClientProgramEdit}
                onOpenClientProfile={(clientId) => void openClientProfile(clientId, "intake")}
                onOpenClientCheckIns={(clientId) => void openClientProfile(clientId, "checkins")}
              />
            ) : view === "calls" ? (
              <CoachCallsPanel coachId={overview.coach.id} />
            ) : view === "brain" ? (
              <CreatorBrainPanel />
            ) : (
              <CoachSettingsPanel
                coach={overview.coach}
                creator={overview.creator}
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
                communityCoach={{
                  id: overview.coach.id as string,
                  name: (overview.coach.name as string) ?? null,
                  brand_name: (overview.coach.brand_name as string) ?? null,
                  handle: (overview.coach.handle as string) ?? null,
                  photo_url: (overview.coach.photo_url as string) ?? null,
                }}
              />
            )}
          </div>
        </main>
      </div>

      {showAddClient ? (
        <AddClientModal
          existingProfileIds={linkedProfileIds}
          coachHandle={(overview?.coach?.handle as string) || null}
          onClose={() => setShowAddClient(false)}
          onAdded={() => void load()}
          onOpenImport={() => setShowImportClients(true)}
        />
      ) : null}

      {showImportClients ? (
        <ImportClientsWizard
          onClose={() => setShowImportClients(false)}
          onImported={() => void load()}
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
  onOpenMessage,
  onOpenClient,
  onOpenPlanReview,
  onViewPrograms,
}: {
  items: CoachNotification[];
  unread: number;
  onViewClients: () => void;
  onOpenMessage?: (clientId: string) => void;
  onOpenClient?: (clientId: string, tab?: ProfileTab) => void;
  onOpenPlanReview?: (clientId: string) => void;
  onViewPrograms?: () => void;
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
                    const clientId = n.client_id?.trim();
                    if (n.kind === "plan_needs_review") {
                      if (clientId && onOpenPlanReview) {
                        onOpenPlanReview(clientId);
                      } else {
                        onViewPrograms?.();
                      }
                      return;
                    }
                    if (n.kind === "weekly_checkin" && clientId && onOpenClient) {
                      onOpenClient(clientId, "checkins");
                    } else if (n.kind === "workout_completed" && clientId && onOpenClient) {
                      onOpenClient(clientId, "logs");
                    } else if (n.kind === "new_client" && clientId && onOpenMessage) {
                      onOpenMessage(clientId);
                    } else if (n.kind === "new_client") {
                      onViewClients();
                    }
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
  totalClients,
  onPick,
  onOpenMessage,
  hasMoreClients = false,
  loadingMoreClients = false,
  onLoadMoreClients,
}: {
  clients: CohortClient[];
  totalClients: number;
  onPick: (c: CohortClient) => void;
  onOpenMessage: (clientId: string) => void;
  hasMoreClients?: boolean;
  loadingMoreClients?: boolean;
  onLoadMoreClients?: () => void;
}) {
  const clientSummary =
    clients.length > 0
      ? hasMoreClients
        ? `Showing ${clients.length} of ${totalClients}`
        : // Prefer the loaded roster length when pagination says "complete" —
          // avoids "3 total" with only 2 rows if totals drift.
          `${clients.length} total`
      : null;

  return (
    <section className="overflow-hidden rounded-xl border border-border-soft bg-surface">
      {clientSummary ? (
        <div className="border-b border-border-soft px-5 py-2.5 text-xs text-text-muted">
          {clientSummary}
        </div>
      ) : null}
      <div className="max-h-[calc(100vh-8rem)] overflow-auto">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 z-10 bg-surface text-text-muted">
            <tr className="border-b border-border-soft">
              <th className="bg-surface px-5 py-4 font-medium">Client</th>
              <th className="bg-surface px-5 py-4 font-medium">Last active</th>
              <th className="bg-surface px-5 py-4 font-medium">Workouts/wk</th>
              <th className="bg-surface px-5 py-4 font-medium">Messages</th>
            </tr>
          </thead>
          <tbody>
            {clients.map((c) => {
              const unread = c.unread_message_count ?? 0;
              const subtitle = c.phone || c.email;
              const slipReasons = inactivityReasonsForClient(c).filter(
                (r) => r !== "waiting_on_you",
              );
              const needsNudge = slipReasons.length > 0;
              return (
                <tr
                  key={c.id}
                  onClick={() => onPick(c)}
                  className="cursor-pointer border-b border-border-soft/60 transition last:border-0 hover:bg-surface-muted"
                >
                  <td className="px-5 py-5">
                    <span className="font-medium text-text-primary">{clientLabel(c)}</span>
                    {subtitle ? (
                      <span className="mt-0.5 block text-xs text-text-muted">{subtitle}</span>
                    ) : null}
                    {c.hit_yesterday ? (
                      <span className="mt-1 block text-xs text-primary">● active yesterday</span>
                    ) : needsNudge ? (
                      <span className="mt-1 block text-xs font-medium text-amber-300/90">
                        ● {inactivityReasonLabel(slipReasons[0]!)}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-5 py-5 text-text-secondary">
                    {relativeTime(c.last_activity_at)}
                  </td>
                  <td className="px-5 py-5 text-text-secondary">
                    {c.workouts_this_week != null && c.workouts_this_week > 0
                      ? c.workouts_this_week
                      : "—"}
                  </td>
                  <td className="px-5 py-5">
                    {unread > 0 ? (
                      <div className="flex max-w-xs items-center gap-2">
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold text-primary">
                            {unread === 1 ? "New message" : `${unread} new messages`}
                          </span>
                          {c.pending_message_preview ? (
                            <span className="mt-0.5 block truncate text-xs text-text-muted">
                              {c.pending_message_preview}
                            </span>
                          ) : null}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenMessage(c.id);
                          }}
                          className="shrink-0 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-black transition hover:bg-primary-bright"
                        >
                          Reply
                        </button>
                      </div>
                    ) : (
                      <span className="text-text-muted">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
            {clients.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-5 py-12 text-center text-text-muted">
                  No clients found.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {hasMoreClients ? (
        <div className="border-t border-border-soft px-5 py-4">
          <button
            type="button"
            onClick={onLoadMoreClients}
            disabled={loadingMoreClients}
            className="w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-2.5 text-sm font-semibold text-text-primary transition hover:bg-surface disabled:opacity-60"
          >
            {loadingMoreClients
              ? "Loading…"
              : `Load more clients (${clients.length} of ${totalClients})`}
          </button>
        </div>
      ) : null}
    </section>
  );
}

type ProfileTab = "intake" | "diet" | "about" | "program" | "logs" | "checkins";

const PROFILE_TABS: { key: ProfileTab; label: string }[] = [
  { key: "intake", label: "Intake" },
  { key: "diet", label: "Diet" },
  { key: "about", label: "About" },
  { key: "program", label: "Program" },
  { key: "logs", label: "Logs" },
  { key: "checkins", label: "Check-ins" },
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
function checkinPhotoEntries(row: unknown): { url: string; label: string }[] {
  const urls = gv(row, "photo_urls");
  const out: { url: string; label: string }[] = [];
  const angleLabel = (angle: unknown, index: number) => {
    const raw = typeof angle === "string" ? angle.trim().toLowerCase() : "";
    if (raw === "front") return "Front";
    if (raw === "side") return "Side";
    if (raw === "back") return "Back";
    return `Photo ${index + 1}`;
  };
  if (Array.isArray(urls)) {
    urls.forEach((item, index) => {
      if (typeof item === "string" && item.length > 0) {
        out.push({ url: item, label: angleLabel(null, index) });
        return;
      }
      if (item && typeof item === "object") {
        const url = gstr(item, "url");
        if (!url) return;
        out.push({ url, label: angleLabel(gv(item, "angle"), index) });
      }
    });
    return out;
  }
  const legacy = gstr(row, "photo_url");
  return legacy ? [{ url: legacy, label: "Photo 1" }] : [];
}

function checkinPhotoUrls(row: unknown): string[] {
  return checkinPhotoEntries(row).map((entry) => entry.url);
}

/** Presale / pipeline lead — not yet a full coaching client. */
function LeadProfileScreen({
  lead,
  onBack,
  onDeleted,
}: {
  lead: CohortLead;
  onBack: () => void;
  onDeleted?: (leadId: string) => void;
}) {
  const name = leadLabel(lead);
  const pipeline = (lead.pipeline_status || "").trim();
  const pipelineMeta = pipeline ? LAUNCH_PIPELINE_META[pipeline] : null;
  const kindLabel =
    lead.kind === "2on1_presale"
      ? "Launch presale"
      : lead.kind === "pipeline"
        ? "Pipeline lead"
        : "Presale waitlist";
  const canDelete = lead.kind !== "2on1_presale" && lead.kind !== "pipeline";
  const phone = lead.phone?.trim();
  const email = lead.email?.trim();
  const signedUp = formatWhen(lead.created_at);
  const lastActive = formatWhen(lead.last_inbound_at || lead.texted_in_at || lead.created_at);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const removeLead = async () => {
    if (!canDelete || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deletePresaleLead(lead.id);
      onDeleted?.(lead.id);
      onBack();
    } catch (e) {
      setDeleteError(
        e instanceof CoachingApiError
          ? e.message
          : e instanceof Error
            ? e.message
            : "Could not delete lead.",
      );
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-text-secondary transition hover:text-text-primary"
        >
          ← Back to overview
        </button>
        {canDelete ? (
          confirmDelete ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-text-muted">Remove from waitlist?</span>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void removeLead()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-500/15 px-3 py-1.5 text-xs font-semibold text-red-300 transition hover:bg-red-500/25 disabled:opacity-50"
              >
                <Trash2 size={14} />
                {deleting ? "Deleting…" : "Yes, delete"}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDelete(false)}
                className="rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary transition hover:border-red-500/40 hover:text-red-300"
            >
              <Trash2 size={14} />
              Delete lead
            </button>
          )
        ) : null}
      </div>

      {deleteError ? (
        <p className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          {deleteError}
        </p>
      ) : null}

      <div className="overflow-hidden rounded-2xl border border-border-soft bg-surface">
        <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex min-w-0 items-center gap-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500/25 to-sky-500/5 text-xl font-bold text-sky-200 ring-1 ring-inset ring-sky-500/20">
              {initialsFrom(name)}
            </div>
            <div className="min-w-0">
              <h1
                className="truncate text-2xl font-bold text-text-primary"
                style={{ fontFamily: "var(--font-display)" }}
              >
                {name}
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <LeadBadge className={leadKindBadgeClass(lead.kind)}>{kindLabel}</LeadBadge>
                {pipelineMeta ? (
                  <LeadBadge className="border-border-soft bg-surface-muted text-text-secondary">
                    {pipelineMeta.label}
                  </LeadBadge>
                ) : null}
              </div>
            </div>
          </div>

          {phone || email ? (
            <div className="flex flex-wrap gap-2">
              {phone ? <LeadQuickAction href={`tel:${phone}`} icon={Phone} label="Call" /> : null}
              {phone ? <LeadQuickAction href={`sms:${phone}`} icon={MessageSquare} label="Text" /> : null}
              {email ? <LeadQuickAction href={`mailto:${email}`} icon={Mail} label="Email" /> : null}
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-1.5 border-t border-border-soft/60 bg-surface-muted/30 px-5 py-3 text-xs text-text-muted sm:px-6">
          <span>
            Signed up <span className="font-medium text-text-secondary">{signedUp ?? "—"}</span>
          </span>
          <span>
            Last active <span className="font-medium text-text-secondary">{lastActive ?? "—"}</span>
          </span>
          {typeof lead.outreach_count === "number" ? (
            <span>
              Touches <span className="font-medium text-text-secondary">{lead.outreach_count}</span>
            </span>
          ) : null}
          {typeof lead.inbound_count === "number" ? (
            <span>
              Replies <span className="font-medium text-text-secondary">{lead.inbound_count}</span>
            </span>
          ) : null}
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <ProfileCard title="Contact">
          <dl className="space-y-0.5 text-sm">
            <LeadContactRow icon={Phone} label="Phone" value={lead.phone} copyable />
            <LeadContactRow icon={Mail} label="Email" value={lead.email} copyable />
            <LeadContactRow icon={Tag} label="Source" value={lead.source} />
            <LeadContactRow icon={Clock} label="Signed up" value={signedUp} />
          </dl>
        </ProfileCard>

        <ProfileCard title="Status">
          <dl className="space-y-3 text-sm">
            <DetailRow label="Kind" value={kindLabel} />
            <DetailRow label="Pipeline" value={pipelineMeta?.label ?? lead.pipeline_status} />
            <DetailRow label="Last active" value={lastActive} />
            <LeadStatusRow label="Paid" when={lead.launch_paid_at} />
            <LeadStatusRow label="Code redeemed" when={lead.code_redeemed_at} />
          </dl>
        </ProfileCard>

        {lead.last_inbound_text ? (
          <ProfileCard title="Latest message">
            <div className="rounded-xl border border-border-soft/60 bg-surface-muted/30 p-4">
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-text-secondary">
                “{lead.last_inbound_text}”
              </p>
            </div>
            {lead.last_inbound_intent ? (
              <p className="mt-2 text-xs text-text-muted">Intent: {lead.last_inbound_intent}</p>
            ) : null}
          </ProfileCard>
        ) : null}

        {lead.ios_clicked_at || lead.android_clicked_at || lead.launch_opened_at || lead.card_saved_at ? (
          <ProfileCard title="Launch activity">
            <dl className="space-y-3 text-sm">
              <DetailRow label="Opened launch" value={formatWhen(lead.launch_opened_at)} />
              <DetailRow label="Saved card" value={formatWhen(lead.card_saved_at)} />
              <DetailRow label="iOS link clicked" value={formatWhen(lead.ios_clicked_at)} />
              <DetailRow label="Android link clicked" value={formatWhen(lead.android_clicked_at)} />
            </dl>
          </ProfileCard>
        ) : null}
      </div>

      <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-border-soft bg-surface-muted/30 px-4 py-3 text-sm text-text-muted">
        <Info size={16} className="mt-0.5 shrink-0 text-text-muted/80" />
        <p>
          This person is on your waitlist or presale list — they are not a full coaching client yet.
          Once they join and complete intake, their full profile will appear here.
        </p>
      </div>
    </div>
  );
}

function leadKindBadgeClass(kind?: string): string {
  if (kind === "2on1_presale") return "border-violet-500/30 bg-violet-500/10 text-violet-200";
  if (kind === "pipeline") return "border-amber-500/30 bg-amber-500/10 text-amber-200";
  return "border-sky-500/30 bg-sky-500/10 text-sky-300";
}

function LeadBadge({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${className ?? ""}`}
    >
      {children}
    </span>
  );
}

function LeadQuickAction({ href, icon: Icon, label }: { href: string; icon: LucideIcon; label: string }) {
  return (
    <a
      href={href}
      className="inline-flex items-center gap-1.5 rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
    >
      <Icon size={15} />
      {label}
    </a>
  );
}

function LeadContactRow({
  icon: Icon,
  label,
  value,
  copyable = false,
}: {
  icon: LucideIcon;
  label: string;
  value: string | null | undefined;
  copyable?: boolean;
}) {
  const display = value?.trim();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (!display) return;
    try {
      await navigator.clipboard.writeText(display);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div className="group -mx-2 flex items-center justify-between gap-4 rounded-lg px-2 py-2 transition hover:bg-surface-muted/40">
      <dt className="flex items-center gap-2 text-text-muted">
        <Icon size={14} className="text-text-muted/70" />
        {label}
      </dt>
      <dd className="flex min-w-0 items-center gap-2 text-right font-medium text-text-primary">
        <span className="truncate">{display || "—"}</span>
        {copyable && display ? (
          <button
            type="button"
            onClick={() => void copy()}
            aria-label={`Copy ${label.toLowerCase()}`}
            className="shrink-0 text-text-muted opacity-0 transition hover:text-primary group-hover:opacity-100"
          >
            {copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
          </button>
        ) : null}
      </dd>
    </div>
  );
}

function LeadStatusRow({ label, when }: { label: string; when?: string | null }) {
  const done = Boolean(when);
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-text-muted">{label}</dt>
      <dd>
        {done ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
            <Check size={12} />
            {formatWhen(when)}
          </span>
        ) : (
          <span className="rounded-full border border-border-soft px-2.5 py-0.5 text-xs text-text-muted">
            Not yet
          </span>
        )}
      </dd>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string | null | undefined }) {
  const display = value?.trim();
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="text-text-muted">{label}</dt>
      <dd className="text-right font-medium text-text-primary">{display || "—"}</dd>
    </div>
  );
}

function formatWhen(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Full-screen, all-in-one coach view of a single client. */
function ClientProfileScreen({
  client,
  onBack,
  onBuildProgram,
  onDeleted,
  initialTab = "intake",
}: {
  client: CohortClient;
  onBack: () => void;
  onBuildProgram?: () => void;
  onDeleted?: (clientId: string) => void;
  initialTab?: ProfileTab;
}) {
  const [data, setData] = useState<ClientDeepDive | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ProfileTab>(initialTab);
  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const deleteClient = async () => {
    const label = clientLabel(client);
    if (
      !window.confirm(
        `Delete ${label} from your roster? Their programs and coaching access will be removed. This can’t be undone.`,
      )
    ) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await removeCoachClient(client.id);
      onDeleted?.(client.id);
      if (!onDeleted) onBack();
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Couldn't delete this client.");
      setDeleting(false);
    }
  };

  const selectedWorkout = useMemo(() => {
    if (!data || !selectedWorkoutId) return null;
    return resolveClientWorkoutDetail(data, selectedWorkoutId);
  }, [data, selectedWorkoutId]);

  const toggleWorkoutSelection = useCallback((workoutId: string) => {
    setSelectedWorkoutId((current) => (current === workoutId ? null : workoutId));
  }, []);

  useEffect(() => {
    setTab(initialTab);
  }, [client.id, initialTab]);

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

  if (selectedWorkout) {
    return (
      <div>
        <button
          type="button"
          onClick={() => setSelectedWorkoutId(null)}
          className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-text-secondary transition hover:text-text-primary"
        >
          ← Back
        </button>
        <ClientWorkoutLogDetail detail={selectedWorkout} />
      </div>
    );
  }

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
        <div className="flex flex-wrap items-center gap-2">
          {onBuildProgram ? (
            <button
              type="button"
              onClick={onBuildProgram}
              className="rounded-[13px] bg-primary px-4 py-2.5 text-sm font-bold text-black transition hover:bg-primary-bright"
            >
              Build program
            </button>
          ) : null}
          <button
            type="button"
            disabled={deleting}
            onClick={() => void deleteClient()}
            className="inline-flex items-center gap-1.5 rounded-[13px] border border-border-soft px-3.5 py-2.5 text-sm font-medium text-text-muted transition hover:border-red-400/40 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Trash2 size={14} />
            {deleting ? "Deleting…" : "Delete"}
          </button>
        </div>
      </div>

      {deleteError ? (
        <p className="mt-3 text-sm text-red-400">{deleteError}</p>
      ) : null}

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
          <>
            <div className="mb-5">
              <RecentWorkoutsPanel
                data={data}
                selectedWorkoutId={selectedWorkoutId}
                onViewAll={() => setTab("logs")}
                onSelectWorkout={toggleWorkoutSelection}
              />
            </div>
            {tab === "intake" ? (
              <ClientIntakePanel
                intake={data.intake ?? null}
                mobile={data.mobile ?? null}
                weight={data.weight}
                weeklyCheckIns={data.weekly_check_ins}
                progressPhotos={data.progress_photos}
              />
            ) : tab === "diet" ? (
              <ClientDietPanel clientId={client.id} />
            ) : tab === "about" ? (
              <AboutTab data={data} />
            ) : tab === "program" ? (
              <ProgramTab data={data} onBuildProgram={onBuildProgram} />
            ) : tab === "logs" ? (
              <LogsTab
                data={data}
                selectedWorkoutId={selectedWorkoutId}
                onSelectWorkout={toggleWorkoutSelection}
              />
            ) : (
              <CheckinsTab
                data={data}
                onUpdated={() => {
                  fetchClientDeepDive(client.id)
                    .then(setData)
                    .catch(() => undefined);
                }}
              />
            )}
          </>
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

function RecentWorkoutsPanel({
  data,
  selectedWorkoutId,
  onViewAll,
  onSelectWorkout,
}: {
  data: ClientDeepDive;
  selectedWorkoutId?: string | null;
  onViewAll: () => void;
  onSelectWorkout?: (workoutId: string) => void;
}) {
  const activities = useMemo(
    () =>
      buildClientWorkoutActivity({
        workouts: data.workouts,
        workout_logs: data.workout_logs,
        mobile: data.mobile,
        limit: 5,
      }),
    [data],
  );
  const thisWeek = workoutsThisWeekCount(
    buildClientWorkoutActivity({
      workouts: data.workouts,
      workout_logs: data.workout_logs,
      mobile: data.mobile,
    }),
  );

  return (
    <ProfileCard title="Recent workouts">
      {activities.length ? (
        <>
          <p className="mb-3 text-xs text-text-muted">
            {thisWeek} this week · program sessions and app workouts in one feed
          </p>
          <div className="space-y-2">
            {activities.map((item) => (
              <WorkoutListRow
                key={item.id}
                title={item.title}
                subtitle={[
                  relativeTime(item.completedAt),
                  item.durationMin ? `${item.durationMin} min` : null,
                  item.setCount ? `${item.setCount} sets` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                source={item.source}
                selected={selectedWorkoutId === item.id}
                onClick={() => onSelectWorkout?.(item.id)}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={onViewAll}
            className="mt-3 text-sm font-semibold text-primary transition hover:text-primary-bright"
          >
            View all logs →
          </button>
        </>
      ) : (
        <EmptyNote>No workouts logged yet. When they finish a program session, it shows up here.</EmptyNote>
      )}
    </ProfileCard>
  );
}

function AboutTab({ data }: { data: ClientDeepDive }) {
  const activity = useMemo(
    () =>
      buildClientWorkoutActivity({
        workouts: data.workouts,
        workout_logs: data.workout_logs,
        mobile: data.mobile,
      }),
    [data],
  );
  const adherencePctVal = gnum(data.adherence?.[0], "workout_adherence_pct");

  return (
    <div className="space-y-5">
      <ProfileCard title="Training activity">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <MiniStat label="Total sessions" value={String(activity.length)} />
          <MiniStat label="This week" value={String(workoutsThisWeekCount(activity))} />
          <MiniStat label="PRs logged" value={String(data.prs.length)} />
          <MiniStat label="Adherence" value={pctLabel(adherencePctVal)} />
        </div>
      </ProfileCard>

      {data.mobile || data.intake ? (
        <ProfileCard>
          <ClientOnboardingPanel mobile={data.mobile ?? null} intake={data.intake ?? null} />
        </ProfileCard>
      ) : (
        <ProfileCard title="Onboarding">
          <EmptyNote>No questionnaire or onboarding answers yet.</EmptyNote>
        </ProfileCard>
      )}
    </div>
  );
}

function ProgramTab({
  data,
  onBuildProgram,
}: {
  data: ClientDeepDive;
  onBuildProgram?: () => void;
}) {
  const program = data.program;
  const cycle = data.cycles?.[0];
  const [activeWeek, setActiveWeek] = useState(0);
  const [expandedDays, setExpandedDays] = useState<Set<string>>(new Set());

  const weeks = useMemo(() => {
    const raw = program?.weeks;
    if (!Array.isArray(raw)) return [] as ProgramWeek[];
    return raw as unknown as ProgramWeek[];
  }, [program]);

  const toggleDay = (key: string) =>
    setExpandedDays((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  if (!program) {
    return (
      <ProfileCard>
        <EmptyNote>No program assigned yet.</EmptyNote>
        {onBuildProgram ? (
          <button
            type="button"
            onClick={onBuildProgram}
            className="mt-4 rounded-[13px] bg-primary px-4 py-2.5 text-sm font-bold text-black transition hover:bg-primary-bright"
          >
            Build program
          </button>
        ) : null}
      </ProfileCard>
    );
  }

  const weekIndex = Math.min(activeWeek, Math.max(0, weeks.length - 1));
  const week = weeks[weekIndex];

  return (
    <div className="space-y-5">
      <ProfileCard>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-text-primary">
              {gstr(program, "name") || "Untitled program"}
            </h3>
            {gv(program, "description") ? (
              <p className="mt-1 text-sm text-text-secondary">{gstr(program, "description")}</p>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
              {weeks.length ? <span>{weeks.length} weeks</span> : null}
              {gnum(program, "sessions_per_week") != null ? (
                <span>{gstr(program, "sessions_per_week")} sessions / week</span>
              ) : null}
              {gv(program, "equipment") ? <span>{gstr(program, "equipment")}</span> : null}
              {gv(program, "status") ? (
                <span className="capitalize">{prettify(gstr(program, "status"))}</span>
              ) : null}
            </div>
          </div>
          {onBuildProgram ? (
            <button
              type="button"
              onClick={onBuildProgram}
              className="shrink-0 rounded-[13px] border border-border-soft px-3 py-2 text-sm font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
            >
              Edit program
            </button>
          ) : null}
        </div>
        {cycle ? (
          <p className="mt-3 text-xs text-text-muted">
            Cycle {gstr(cycle, "cycle_number") || "—"} · {fmtDate(gv(cycle, "start_date"))} →{" "}
            {fmtDate(gv(cycle, "end_date"))}
          </p>
        ) : null}
      </ProfileCard>

      {weeks.length ? (
        <ProfileCard title="Program structure">
          <div className="mb-4 flex flex-wrap gap-1.5">
            {weeks.map((w, index) => (
              <button
                key={index}
                type="button"
                onClick={() => setActiveWeek(index)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  index === weekIndex
                    ? "bg-primary text-black"
                    : "bg-surface-muted text-text-secondary hover:text-text-primary"
                }`}
              >
                {w.label?.trim() || `Week ${w.week ?? index + 1}`}
              </button>
            ))}
          </div>

          {week ? (
            <div className="space-y-2">
              {week.status === "locked" || !(week.workouts?.length) ? (
                <EmptyNote>
                  Week {week.week ?? weekIndex + 1} unlocks after the client completes their weekly
                  check-in. Only generated weeks contain workouts.
                </EmptyNote>
              ) : null}
              {(week.workouts ?? []).map((day, dayIndex) => {
                const dayKey = `${weekIndex}-${dayIndex}`;
                const isOpen = expandedDays.has(dayKey);
                const exerciseCount = day.exercises?.length ?? 0;
                return (
                  <div key={dayKey} className="rounded-lg border border-border-soft bg-surface-muted">
                    <button
                      type="button"
                      onClick={() => toggleDay(dayKey)}
                      className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
                    >
                      <div>
                        <p className="text-sm font-semibold text-text-primary">
                          {day.name?.trim() || `Day ${day.day ?? dayIndex + 1}`}
                        </p>
                        <p className="text-xs text-text-muted">
                          {exerciseCount} exercise{exerciseCount === 1 ? "" : "s"}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs text-text-muted">{isOpen ? "Hide" : "View"}</span>
                    </button>
                    {isOpen && exerciseCount ? (
                      <div className="border-t border-border-soft px-3 py-2">
                        <table className="w-full text-left text-sm">
                          <thead>
                            <tr className="text-[11px] uppercase tracking-wide text-text-muted">
                              <th className="py-1 pr-3 font-semibold">Exercise</th>
                              <th className="py-1 pr-3 font-semibold">Sets</th>
                              <th className="py-1 font-semibold">Reps</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(day.exercises ?? []).map((exercise, exerciseIndex) => (
                              <tr key={exerciseIndex} className="border-t border-border-soft/60">
                                <td className="py-1.5 pr-3 text-text-primary">{exercise.name || "—"}</td>
                                <td className="py-1.5 pr-3 text-text-secondary">{exercise.sets || "—"}</td>
                                <td className="py-1.5 text-text-secondary">{exercise.reps || "—"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {(day.exercises ?? []).some((exercise) => exercise.notes?.trim()) ? (
                          <div className="mt-2 space-y-1">
                            {(day.exercises ?? [])
                              .filter((exercise) => exercise.notes?.trim())
                              .map((exercise, exerciseIndex) => (
                                <p key={exerciseIndex} className="text-xs text-text-muted">
                                  <span className="text-text-secondary">{exercise.name}:</span>{" "}
                                  {exercise.notes}
                                </p>
                              ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </ProfileCard>
      ) : (
        <ProfileCard>
          <EmptyNote>This program has no weeks defined yet.</EmptyNote>
        </ProfileCard>
      )}
    </div>
  );
}

function LogsTab({
  data,
  selectedWorkoutId,
  onSelectWorkout,
}: {
  data: ClientDeepDive;
  selectedWorkoutId?: string | null;
  onSelectWorkout?: (workoutId: string) => void;
}) {
  const activities = useMemo(
    () =>
      buildClientWorkoutActivity({
        workouts: data.workouts,
        workout_logs: data.workout_logs,
        mobile: data.mobile,
        limit: 50,
      }),
    [data],
  );

  if (!activities.length) {
    return (
      <ProfileCard>
        <EmptyNote>No workout sessions logged yet.</EmptyNote>
      </ProfileCard>
    );
  }

  return (
    <div className="space-y-2.5">
      {activities.map((item) => (
        <WorkoutListRow
          key={item.id}
          title={item.title}
          subtitle={[
            fmtDate(item.completedAt),
            item.durationMin ? `${item.durationMin} min` : null,
            item.setCount ? `${item.setCount} sets` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
          source={item.source}
          selected={selectedWorkoutId === item.id}
          onClick={() => onSelectWorkout?.(item.id)}
        />
      ))}
    </div>
  );
}

function WeeklyCheckInDetailModal({
  checkin,
  onClose,
}: {
  checkin: Record<string, unknown>;
  onClose: () => void;
}) {
  const photos = checkinPhotoEntries(checkin);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border-soft bg-surface shadow-2xl shadow-black/40"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="weekly-checkin-detail-title"
      >
        <div className="flex items-center justify-between border-b border-border-soft px-4 py-3">
          <h3 id="weekly-checkin-detail-title" className="text-sm font-semibold text-text-primary">
            Check-in · {fmtDate(gv(checkin, "week_start") ?? gv(checkin, "week_start_date"))}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <div className="space-y-4 p-4">
          {photos.length ? (
            <div className="space-y-3">
              {photos.map((photo) => (
                <div key={`${photo.url}-${photo.label}`} className="space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                    {photo.label}
                  </p>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.url}
                    alt={`${photo.label} progress photo`}
                    className="max-h-[min(70vh,520px)] w-full rounded-xl bg-surface-muted object-contain"
                  />
                </div>
              ))}
            </div>
          ) : (
            <EmptyNote>No progress photos for this check-in.</EmptyNote>
          )}

          <div className="space-y-2 text-sm text-text-secondary">
            {gnum(checkin, "weight_lbs") != null ? (
              <p>
                <span className="text-text-muted">Weight:</span>{" "}
                <span className="text-text-primary">{Math.round(gnum(checkin, "weight_lbs")!)} lb</span>
              </p>
            ) : null}
            {gv(checkin, "notes") ? (
              <p>
                <span className="text-text-muted">Notes:</span> {gstr(checkin, "notes")}
              </p>
            ) : null}
            {gnum(checkin, "adherence_workout_pct") != null ? (
              <p className="text-xs text-text-muted">
                {gnum(checkin, "adherence_workout_pct") != null
                  ? `Workout ${pctLabel(gnum(checkin, "adherence_workout_pct"))}`
                  : null}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary">
              {gnum(checkin, "energy_level") != null ? (
                <span>Energy {gstr(checkin, "energy_level")}/5</span>
              ) : null}
              {gnum(checkin, "sleep_quality") != null ? (
                <span>Sleep {gstr(checkin, "sleep_quality")}/5</span>
              ) : null}
              {gnum(checkin, "stress_level") != null ? (
                <span>Stress {gstr(checkin, "stress_level")}/5</span>
              ) : null}
            </div>
            {gv(checkin, "what_worked") ? (
              <p>
                <span className="text-text-muted">Worked:</span> {gstr(checkin, "what_worked")}
              </p>
            ) : null}
            {gv(checkin, "what_did_not") ? (
              <p>
                <span className="text-text-muted">Struggled:</span> {gstr(checkin, "what_did_not")}
              </p>
            ) : null}
            {gv(checkin, "next_week_focus") ? (
              <p>
                <span className="text-text-muted">Next week:</span> {gstr(checkin, "next_week_focus")}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function CheckinsTab({
  data,
  onUpdated,
}: {
  data: ClientDeepDive;
  onUpdated?: () => void;
}) {
  const [selectedCheckin, setSelectedCheckin] = useState<Record<string, unknown> | null>(null);
  const [savingCadence, setSavingCadence] = useState(false);
  const [cadenceError, setCadenceError] = useState<string | null>(null);

  const clientId = data.client.id;
  const currentDays = gnum(data.client, "check_in_interval_days") ?? 7;

  const saveCadence = async (days: number) => {
    if (days === currentDays) return;
    setSavingCadence(true);
    setCadenceError(null);
    try {
      await updateClientSettings(clientId, { check_in_interval_days: days });
      onUpdated?.();
    } catch (e) {
      setCadenceError(e instanceof Error ? e.message : "Could not save check-in frequency.");
    } finally {
      setSavingCadence(false);
    }
  };

  return (
    <div className="space-y-5">
      {selectedCheckin ? (
        <WeeklyCheckInDetailModal checkin={selectedCheckin} onClose={() => setSelectedCheckin(null)} />
      ) : null}

      <ProfileCard title="Check-in frequency">
        <p className="mb-3 text-sm text-text-secondary">
          How often this client should submit progress photos, weight, and notes in the app.
          Defaults to weekly until you change it.
        </p>
        <div className="flex flex-wrap gap-2">
          {[
            { days: 7, label: "Weekly" },
            { days: 3, label: "Every 3 days" },
            { days: 2, label: "Every 2 days" },
            { days: 1, label: "Daily" },
          ].map((opt) => {
            const active = currentDays === opt.days;
            return (
              <button
                key={opt.days}
                type="button"
                disabled={savingCadence}
                onClick={() => void saveCadence(opt.days)}
                className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition ${
                  active
                    ? "border-primary bg-primary-soft text-primary-soft-text"
                    : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/40"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        {cadenceError ? <p className="mt-2 text-sm text-red-400">{cadenceError}</p> : null}
      </ProfileCard>

      <ProfileCard title={`Check-ins (${data.weekly_check_ins.length})`}>
        {data.weekly_check_ins.length ? (
          <div className="space-y-2">
            {data.weekly_check_ins.map((w, i) => {
              const photos = checkinPhotoUrls(w);
              const weightLabel =
                gnum(w, "weight_lbs") != null ? `${Math.round(gnum(w, "weight_lbs")!)} lb` : null;
              const workoutLabel =
                gnum(w, "adherence_workout_pct") != null
                  ? `workout ${pctLabel(gnum(w, "adherence_workout_pct"))}`
                  : "workout —";
              const nutritionLabel =
                gnum(w, "adherence_nutrition_pct") != null
                  ? `nutrition ${pctLabel(gnum(w, "adherence_nutrition_pct"))}`
                  : "nutrition —";

              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => setSelectedCheckin(w as Record<string, unknown>)}
                  className="flex w-full items-center gap-3 rounded-lg border border-border-soft bg-surface-muted px-3 py-2.5 text-left transition hover:border-primary/40 hover:bg-surface"
                >
                  {photos[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={photos[0]}
                      alt=""
                      className="h-11 w-11 shrink-0 rounded-lg object-cover"
                    />
                  ) : (
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-surface text-text-muted">
                      <Camera size={18} />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-text-primary">
                      {fmtDate(gv(w, "week_start") ?? gv(w, "week_start_date"))}
                    </span>
                    {gv(w, "notes") ? (
                      <span className="mt-0.5 block truncate text-xs text-text-muted">{gstr(w, "notes")}</span>
                    ) : photos.length ? (
                      <span className="mt-0.5 block text-xs text-text-muted">
                        {photos.length === 1 ? "1 photo" : `${photos.length} photos`} · Tap to view
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-right text-xs text-text-muted">
                    <span className="block">{workoutLabel}</span>
                    <span className="block">{nutritionLabel}</span>
                    {weightLabel ? <span className="block text-text-secondary">{weightLabel}</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <EmptyNote>No check-ins yet.</EmptyNote>
        )}
      </ProfileCard>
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

function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

type AgoraClient = import("agora-rtc-sdk-ng").IAgoraRTCClient;
type AgoraLocalTrack = import("agora-rtc-sdk-ng").ILocalTrack;
type AgoraCameraTrack = import("agora-rtc-sdk-ng").ICameraVideoTrack;
type AgoraRemoteUser = import("agora-rtc-sdk-ng").IAgoraRTCRemoteUser;

function CoachLiveControl({ coachId }: { coachId: string }) {
  const [current, setCurrent] = useState<CoachLiveSession | null>(null);
  const [recent, setRecent] = useState<CoachLiveSession[]>([]);
  const [join, setJoin] = useState<CoachLiveJoin | null>(null);
  const [title, setTitle] = useState("Live coaching");
  const [isPublicLive, setIsPublicLive] = useState(true);
  const [phase, setPhase] = useState<"loading" | "idle" | "starting" | "live" | "ending">(
    "loading",
  );
  const [startingStep, setStartingStep] = useState<CoachLiveSetupStage | null>(null);
  const [hasPreview, setHasPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorInfo, setErrorInfo] = useState<CoachLiveSetupErrorInfo | null>(null);
  const [hdMode, setHdMode] = useState(false);
  const [hasCoHostVideo, setHasCoHostVideo] = useState(false);
  const videoRef = useRef<HTMLDivElement | null>(null);
  const coHostVideoRef = useRef<HTMLDivElement | null>(null);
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
      setRecent(sessionsPayload.sessions ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load live status.");
    } finally {
      setPhase((prev) => (prev === "loading" ? "idle" : prev));
    }
  }, []);

  useEffect(() => {
    preloadAgoraRtc();
    void loadLiveState();
    return () => {
      void cleanupAgora();
    };
  }, [loadLiveState]);

  useEffect(() => {
    if (phase !== "starting") return;
    const timeoutId = window.setTimeout(() => {
      setPhase((prev) => {
        if (prev !== "starting") return prev;
        void cleanupAgora();
        const timeoutErr = toCoachLiveSetupError(
          new Error("Camera setup timed out"),
          startingStep ?? "camera",
        );
        setErrorInfo(timeoutErr.info);
        setError(timeoutErr.info.summary);
        logCoachLiveSetup("error", "setup_timeout", {
          coachId,
          stage: startingStep,
          debugCode: timeoutErr.info.debugCode,
        });
        setHasPreview(false);
        setStartingStep(null);
        return "idle";
      });
    }, 45_000);
    return () => window.clearTimeout(timeoutId);
  }, [phase]);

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
    if (coHostVideoRef.current) coHostVideoRef.current.innerHTML = "";
    setHasCoHostVideo(false);
    setHasPreview(false);
    setStartingStep(null);
  };

  const connectAgora = async (
    payload: CoachLiveJoin,
    tracks: AgoraLocalTrack[],
  ) => {
    if (payload.provider !== "agora") {
      throw toCoachLiveSetupError(
        new Error("This live provider is not supported in the dashboard yet."),
        "connecting",
      );
    }
    const AgoraRTC = (await import("agora-rtc-sdk-ng")).default;
    if (!AgoraRTC.checkSystemRequirements()) {
      throw toCoachLiveSetupError(
        new Error("This browser does not support Agora livestreaming."),
        "connecting",
      );
    }
    const client = AgoraRTC.createClient({ mode: "live", codec: "h264", role: "host" });
    clientRef.current = client;

    const playCoHostAudio = (user: AgoraRemoteUser) => {
      if (!user.audioTrack) return;
      try {
        user.audioTrack.play();
      } catch {
        /* browser autoplay policies — audio still routes once allowed */
      }
    };

    const playCoHostVideo = (user: AgoraRemoteUser) => {
      if (!user.videoTrack || !coHostVideoRef.current) return;
      try {
        coHostVideoRef.current.innerHTML = "";
        user.videoTrack.play(coHostVideoRef.current);
        setHasCoHostVideo(true);
      } catch {
        /* rendering failure degrades to audio-only — never break the broadcast */
      }
    };

    const subscribeCoHost = async (user: AgoraRemoteUser) => {
      if (user.hasAudio) {
        await client.subscribe(user, "audio");
        playCoHostAudio(user);
      }
      if (user.hasVideo) {
        await client.subscribe(user, "video");
        playCoHostVideo(user);
      }
    };

    client.on("user-published", async (user, mediaType) => {
      try {
        if (mediaType === "audio") {
          await client.subscribe(user, "audio");
          playCoHostAudio(user);
        } else if (mediaType === "video") {
          await client.subscribe(user, "video");
          playCoHostVideo(user);
        }
      } catch (err) {
        logCoachLiveSetup("warn", "cohost_subscribe_failed", {
          coachId,
          sessionId: payload.session_id,
          uid: user.uid,
          mediaType,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    const clearCoHostVideo = () => {
      if (coHostVideoRef.current) coHostVideoRef.current.innerHTML = "";
      setHasCoHostVideo(false);
    };
    client.on("user-unpublished", (_user, mediaType) => {
      if (mediaType === "video") clearCoHostVideo();
    });
    client.on("user-left", clearCoHostVideo);

    await client.setClientRole("host");
    try {
      await client.join(payload.app_id, payload.channel, payload.token, payload.uid);
      await client.publish(tracks);
      for (const user of client.remoteUsers) {
        try {
          await subscribeCoHost(user);
        } catch (err) {
          logCoachLiveSetup("warn", "cohost_subscribe_failed", {
            coachId,
            sessionId: payload.session_id,
            uid: user.uid,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } catch (err) {
      throw toCoachLiveSetupError(err, "connecting");
    }
    if (videoRef.current) {
      playCoachLivePreview(tracks[1] as AgoraCameraTrack, videoRef.current);
    }
    logCoachLiveSetup("info", "agora_publish_ok", {
      coachId,
      sessionId: payload.session_id,
      channel: payload.channel,
    });
  };

  const startingButtonLabel = (() => {
    if (phase !== "starting") return null;
    switch (startingStep) {
      case "camera":
        return "Allow camera…";
      case "preview":
        return "Opening studio…";
      case "room":
        return "Creating room…";
      case "connecting":
        return "Going live…";
      default:
        return "Starting…";
    }
  })();

  const openStudio = async (
    createSession: () => Promise<CoachLiveJoin>,
    { rollbackSessionOnFailure = false }: { rollbackSessionOnFailure?: boolean } = {},
  ) => {
    if (phase === "starting" || phase === "ending") return;
    setPhase("starting");
    setError(null);
    setErrorInfo(null);
    setHasPreview(false);
    let step: CoachLiveSetupStage = "camera";
    let createdSessionId: string | null = null;

    logCoachLiveSetup("info", "setup_started", {
      coachId,
      hdMode,
      rollbackSessionOnFailure,
      hasServerLive,
    });

    try {
      setStartingStep("camera");
      step = "camera";
      const local = await acquireCoachLiveTracks(hdMode ? "hd" : "standard");
      if (local.quality !== (hdMode ? "hd" : "standard")) {
        setHdMode(false);
      }
      const tracks = [local.audioTrack, local.videoTrack];
      tracksRef.current = tracks;

      step = "preview";
      setStartingStep("preview");
      playCoachLivePreview(local.videoTrack, videoRef.current);
      setHasPreview(true);

      step = "room";
      setStartingStep("room");
      const payload = await createSession();
      createdSessionId = payload.session_id;
      setJoin(payload);

      step = "connecting";
      setStartingStep("connecting");
      await connectAgora(payload, tracks);

      setStartingStep(null);
      setPhase("live");
      logCoachLiveSetup("info", "setup_succeeded", {
        coachId,
        sessionId: payload.session_id,
      });
      void loadLiveState();
    } catch (err) {
      const setupErr = toCoachLiveSetupError(err, step);
      logCoachLiveSetup("error", "setup_failed", {
        coachId,
        stage: step,
        kind: setupErr.info.kind,
        debugCode: setupErr.info.debugCode,
        rawMessage: setupErr.info.rawMessage,
        hadServerLive: hasServerLive,
        rollbackSessionOnFailure,
        createdSessionId,
      });
      await cleanupAgora();
      if (rollbackSessionOnFailure && createdSessionId) {
        try {
          await endCoachLive(createdSessionId);
        } catch (rollbackErr) {
          logCoachLiveSetup("warn", "rollback_end_failed", {
            coachId,
            sessionId: createdSessionId,
            error: rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr),
          });
        }
        setJoin(null);
        setCurrent(null);
      }
      setErrorInfo(setupErr.info);
      setError(setupErr.info.summary);
      setPhase("idle");
    }
  };

  const applyVideoQuality = async (enabled: boolean) => {
    setHdMode(enabled);
    const quality: LiveVideoQuality = enabled ? "hd" : "standard";
    const videoTrack = tracksRef.current[1] as AgoraCameraTrack | undefined;
    if (!videoTrack) return;
    try {
      await videoTrack.setEncoderConfiguration(webLiveEncoderConfig(quality));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update video quality.");
    }
  };

  const start = async () => {
    await openStudio(
      async () => {
        const payload = await startCoachLive(title.trim() || undefined, isPublicLive);
        setCurrent({
          id: payload.session_id,
          coach_id: coachId,
          title: payload.title ?? title.trim() ?? "Live coaching",
          status: "live",
          provider: payload.provider,
          provider_channel_id: payload.channel,
          started_at: new Date().toISOString(),
        });
        return payload;
      },
      { rollbackSessionOnFailure: true },
    );
  };

  const reconnect = async () => {
    if (!activeSessionId) return;
    await openStudio(async () => {
      const payload = await joinCoachLiveAsHost(activeSessionId);
      return payload;
    });
  };

  const end = async () => {
    if (!activeSessionId || phase === "ending") return;
    setPhase("ending");
    setError(null);
    setErrorInfo(null);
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

  const sharedCommunityLive =
    hasServerLive && Boolean(current?.coach_id) && current.coach_id !== coachId;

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
            Broadcast to paid coaching subscribers, or go public for free story links at{" "}
            <span className="font-medium text-text-secondary">fitfo.app/live/jacob-and-nuno</span>.
          </p>
          {sharedCommunityLive ? (
            <p className="mt-2 rounded-xl border border-primary/25 bg-primary/10 px-3 py-2 text-xs leading-relaxed text-text-secondary">
              Your co-host already opened the Jacob &amp; Nuno live room. Tap{" "}
              <span className="font-semibold text-text-primary">Open Studio</span> to join as
              co-host — each coach uses their own camera.
            </p>
          ) : null}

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

          <div className="mt-4">
            <ToggleField
              label="Public live (free)"
              hint="Anyone can watch from fitfo.app/live — use this for Instagram story links."
              checked={isPublicLive}
              onChange={setIsPublicLive}
            />
          </div>

          <div className="mt-4">
            <ToggleField
              label="HD Mode"
              hint="720p at 30 fps for sharper video on member phones. Wi-Fi recommended."
              checked={hdMode}
              onChange={(enabled) => void applyVideoQuality(enabled)}
            />
          </div>

          {errorInfo ? (
            <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-4 text-sm text-red-100">
              <p className="font-semibold text-red-200">{errorInfo.title}</p>
              <p className="mt-1 leading-relaxed text-red-100/90">{errorInfo.summary}</p>
              <p className="mt-3 text-[11px] font-bold uppercase tracking-wide text-red-200/80">
                What to do
              </p>
              <ol className="mt-2 list-decimal space-y-2 pl-5 leading-relaxed text-red-100/90">
                {errorInfo.steps.map((stepText) => (
                  <li key={stepText}>{stepText}</li>
                ))}
              </ol>
              <p className="mt-3 text-[11px] text-red-200/70">
                Support code: {errorInfo.debugCode}
              </p>
            </div>
          ) : error ? (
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
                {phase === "starting" ? (startingButtonLabel ?? "Starting…") : "Go Live"}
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
                  {phase === "ending"
                    ? "Ending..."
                    : phase === "starting"
                      ? (startingButtonLabel ?? "Starting…")
                      : isLive
                        ? "End Stream"
                        : "Open Studio"}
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
            <div
              className={`absolute right-3 bottom-3 z-10 aspect-[3/4] w-24 overflow-hidden rounded-lg border border-white/40 bg-black shadow-lg ${
                hasCoHostVideo ? "" : "hidden"
              }`}
            >
              <div ref={coHostVideoRef} className="h-full w-full" />
              <span className="absolute bottom-1 left-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[9px] font-bold text-white">
                Co-host
              </span>
            </div>
            {isLive && hdMode ? (
              <span className="absolute right-3 top-3 z-10 rounded-full bg-black/60 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white">
                HD
              </span>
            ) : null}
            {isLive ? (
              <span className="absolute left-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full bg-red-500/90 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                Live
              </span>
            ) : null}
            {phase === "starting" && !hasPreview ? (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/85 px-6 text-center">
                <span className="h-9 w-9 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                <p className="text-sm font-semibold text-white">
                  {coachLiveSetupStageLabel(startingStep ?? "camera")}
                </p>
                <p className="text-xs leading-relaxed text-text-muted">
                  Your browser should ask to use your camera and microphone. Tap{" "}
                  <span className="font-semibold text-text-secondary">Allow</span>.
                </p>
              </div>
            ) : null}
            {phase === "starting" && hasPreview ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/90 to-transparent px-4 pb-4 pt-10">
                <p className="text-center text-xs font-semibold text-white">
                  {coachLiveSetupStageLabel(startingStep ?? "connecting")}
                </p>
              </div>
            ) : null}
            {!isLive && !hasPreview && phase !== "starting" ? (
              <div className="absolute inset-0 flex h-full w-full items-center justify-center px-6 text-center text-sm text-text-muted">
                Camera preview appears when studio opens.
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {activeSessionId ? (
        <CoachLiveChatPanel sessionId={activeSessionId} live={hasServerLive} />
      ) : (
        <CoachVideoLibraryPanel
          sessions={recent}
          onUpdated={() => void loadLiveState()}
        />
      )}
    </section>
  );
}

function formatLiveSessionWhen(iso?: string | null): string | null {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function sessionReplayUrl(session: CoachLiveSession): string {
  return (session.replay_url || session.recording_url || "").trim();
}

function sortPastLiveSessions(sessions: CoachLiveSession[]): CoachLiveSession[] {
  const seen = new Set<string>();
  return sessions
    .filter((session) => {
      const status = (session.status || "").toLowerCase();
      if (status === "cancelled" || status === "scheduled") {
        return false;
      }
      if (!(status === "ended" || status === "replay" || Boolean(session.ended_at))) {
        return false;
      }
      if (!session.id || seen.has(session.id)) {
        return false;
      }
      seen.add(session.id);
      return true;
    })
    .sort((a, b) => {
      const aTime = new Date(a.ended_at || a.started_at || a.scheduled_start_at || 0).getTime();
      const bTime = new Date(b.ended_at || b.started_at || b.scheduled_start_at || 0).getTime();
      return bTime - aTime;
    });
}

function liveSessionRowTitle(session: CoachLiveSession): string {
  const raw = (session.title || "").trim();
  const when = formatLiveSessionWhen(
    session.ended_at || session.started_at || session.scheduled_start_at,
  );
  const isGeneric = !raw || /^live coaching$/i.test(raw);
  if (isGeneric) {
    return when ? `Coaching call · ${when}` : "Coaching call";
  }
  return when ? `${raw} · ${when}` : raw;
}

function CoachVideoLibraryPanel({
  sessions,
  onUpdated,
}: {
  sessions: CoachLiveSession[];
  onUpdated: () => void;
}) {
  const [showAllNeedsReplay, setShowAllNeedsReplay] = useState(false);
  const [showInLibrary, setShowInLibrary] = useState(false);
  const past = sortPastLiveSessions(sessions);
  const needsReplay = past.filter((session) => !sessionReplayUrl(session));
  const inLibrary = past.filter((session) => sessionReplayUrl(session));
  const visibleNeedsReplay = showAllNeedsReplay ? needsReplay : needsReplay.slice(0, 5);

  if (past.length === 0) {
    return (
      <div className="mt-5 border-t border-border-soft pt-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
          Video library
        </p>
        <p className="mt-2 text-sm text-text-secondary">
          After you end a live call, paste a replay link here so members can watch anything they
          missed.
        </p>
      </div>
    );
  }

  return (
    <div className="mt-5 border-t border-border-soft pt-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
        Video library
      </p>
      <p className="mt-1 text-sm text-text-secondary">
        Add a Zoom / Drive / MP4 link so clients can catch missed calls in the app.
      </p>

      {needsReplay.length > 0 ? (
        <div className="mt-3 space-y-3">
          <p className="text-xs font-medium text-text-muted">
            Needs replay link ({needsReplay.length})
          </p>
          {visibleNeedsReplay.map((session) => (
            <CoachReplayRow key={session.id} session={session} onUpdated={onUpdated} />
          ))}
          {needsReplay.length > 5 ? (
            <button
              type="button"
              onClick={() => setShowAllNeedsReplay((open) => !open)}
              className="text-xs font-medium text-primary transition hover:text-primary-bright"
            >
              {showAllNeedsReplay
                ? "Show fewer"
                : `Show all ${needsReplay.length} calls needing a link`}
            </button>
          ) : null}
        </div>
      ) : (
        <p className="mt-3 text-sm text-text-secondary">
          All recent calls are in the library. Members can watch them in the app.
        </p>
      )}

      {inLibrary.length > 0 ? (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => setShowInLibrary((open) => !open)}
            className="text-xs font-medium text-text-muted transition hover:text-text-secondary"
          >
            {showInLibrary ? "Hide" : "Show"} {inLibrary.length} call
            {inLibrary.length === 1 ? "" : "s"} already in library
          </button>
          {showInLibrary ? (
            <div className="mt-2 space-y-3">
              {inLibrary.map((session) => (
                <CoachReplayRow key={session.id} session={session} onUpdated={onUpdated} />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function CoachReplayRow({
  session,
  onUpdated,
}: {
  session: CoachLiveSession;
  onUpdated: () => void;
}) {
  const existing = sessionReplayUrl(session);
  const [url, setUrl] = useState(existing);
  const [editing, setEditing] = useState(!existing);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const next = sessionReplayUrl(session);
    setUrl(next);
    setSaved(false);
    setError(null);
    setEditing(!next);
  }, [session.id, session.replay_url, session.recording_url]);

  const save = async () => {
    const next = url.trim();
    if (!next) {
      setError("Paste a replay URL first.");
      return;
    }
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await updateCoachLiveSession(session.id, { replay_url: next });
      setSaved(true);
      setEditing(false);
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save replay link.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-border-soft bg-surface-muted px-3 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-text-primary">{liveSessionRowTitle(session)}</p>
          <p className="mt-0.5 text-xs text-text-muted">
            {existing ? "In video library — members can watch in the app" : "No replay link yet"}
          </p>
        </div>
        {existing && !editing ? (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="shrink-0 text-xs font-medium text-primary transition hover:text-primary-bright"
          >
            Edit link
          </button>
        ) : null}
      </div>
      {editing || !existing ? (
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input
            type="url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setSaved(false);
            }}
            placeholder="https://… replay or recording link"
            className="min-w-0 flex-1 rounded-lg border border-border-soft bg-surface px-3 py-2 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-primary/40"
          />
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="shrink-0 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-black transition hover:bg-primary-bright disabled:opacity-60"
          >
            {saving ? "Saving…" : existing ? "Update" : "Add to library"}
          </button>
        </div>
      ) : (
        <p className="mt-2 truncate text-xs text-text-secondary">{existing}</p>
      )}
      {error ? <p className="mt-2 text-xs text-red-400">{error}</p> : null}
      {saved ? <p className="mt-2 text-xs text-emerald-400">Saved — members can watch this now.</p> : null}
    </div>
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
  const [mutedUserIds, setMutedUserIds] = useState<Set<string>>(new Set());
  const [muteMenuFor, setMuteMenuFor] = useState<string | null>(null);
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

  const loadMutes = useCallback(async () => {
    try {
      const payload = await fetchCoachLiveChatMutes(sessionId);
      setMutedUserIds(new Set((payload.mutes ?? []).map((m) => m.user_id)));
    } catch {
      // Non-fatal: moderation state simply won't reflect until next poll.
    }
  }, [sessionId]);

  useEffect(() => {
    void load(false);
    void loadMutes();
    const id = window.setInterval(() => {
      void load(true);
      void loadMutes();
    }, 3000);
    return () => window.clearInterval(id);
  }, [load, loadMutes]);

  const MUTE_OPTIONS: { label: string; duration: CoachLiveMuteDuration }[] = [
    { label: "1 hour", duration: "1h" },
    { label: "24 hours", duration: "24h" },
    { label: "7 days", duration: "7d" },
    { label: "Forever", duration: "forever" },
  ];

  const mute = async (userId: string, duration: CoachLiveMuteDuration) => {
    setMuteMenuFor(null);
    try {
      await muteCoachLiveChatParticipant(sessionId, userId, duration);
      setMutedUserIds((prev) => new Set(prev).add(userId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mute participant.");
    }
  };

  const unmute = async (userId: string) => {
    try {
      await unmuteCoachLiveChatParticipant(sessionId, userId);
      setMutedUserIds((prev) => {
        const next = new Set(prev);
        next.delete(userId);
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not unmute participant.");
    }
  };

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
            const userId = item.user_id;
            const isMuted = Boolean(userId && mutedUserIds.has(userId));
            const menuOpen = muteMenuFor === item.id;
            return (
              <div
                key={item.id}
                className={`rounded-lg px-3 py-2 ${
                  isCoach ? "border border-primary/40 bg-primary/10" : "bg-surface"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-bold ${isCoach ? "text-primary" : "text-text-muted"}`}>
                    {liveChatAuthorLabel(item)}
                  </span>
                  {isMuted ? (
                    <span className="rounded-full bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold text-text-muted">
                      Muted
                    </span>
                  ) : null}
                  <div className="ml-auto flex items-center gap-2">
                    {!isCoach && userId ? (
                      isMuted ? (
                        <button
                          type="button"
                          onClick={() => void unmute(userId)}
                          className="text-[11px] font-medium text-text-muted hover:text-text-primary"
                        >
                          Unmute
                        </button>
                      ) : (
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setMuteMenuFor(menuOpen ? null : item.id)}
                            className="text-[11px] font-medium text-text-muted hover:text-text-primary"
                          >
                            Mute
                          </button>
                          {menuOpen ? (
                            <div className="absolute right-0 z-10 mt-1 w-32 overflow-hidden rounded-lg border border-border-soft bg-surface shadow-lg">
                              {MUTE_OPTIONS.map((option) => (
                                <button
                                  key={option.duration}
                                  type="button"
                                  onClick={() => void mute(userId, option.duration)}
                                  className="block w-full px-3 py-1.5 text-left text-[11px] text-text-secondary hover:bg-surface-muted hover:text-text-primary"
                                >
                                  {option.label}
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      )
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void remove(item.id)}
                      className="text-[11px] font-medium text-text-muted hover:text-red-300"
                    >
                      Delete
                    </button>
                  </div>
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

function CoachCallsPanel({ coachId }: { coachId: string }) {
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
          Go live with clients inside FitFo.
        </p>
      </div>

      <CoachLiveControl coachId={coachId} />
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
  onSaved: (updated: CoachProfile) => void;
  communityCoach?: DuoPanelCoach | null;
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
    bio: coachField(coach.bio) || "",
    pitch: coachField(coach.pitch) || coachField(creator?.tagline) || "",
    photoUrl: coachField(coach.photo_url) || coachField(creator?.avatar_url) || null,
  };
}

function CoachSettingsPanel({
  coach,
  creator = null,
  onSaved,
  communityCoach = null,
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
  const [salesPreviewDraft, setSalesPreviewDraft] = useState<SalesPagePreviewDraft | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState(false);

  const resetForm = useCallback(() => {
    const next = applyCreatorFallbacks(coach, creator);
    setName(next.name);
    setBrandName(next.brandName);
    setHandle(next.handle);
    setEmail(coachField(coach.email));
    setBio(next.bio);
    setPitch(next.pitch);
    setPhotoUrl(next.photoUrl);
    setPassword("");
    setConfirmPassword("");
    setSalesPreviewDraft(null);
    setError(null);
    setSaved(false);
  }, [coach, creator]);

  useEffect(() => {
    resetForm();
  }, [coach.id, resetForm]);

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

  const previewInput = useMemo(
    () =>
      buildCoachSettingsPreviewInput({
        name,
        brandName,
        handle,
        bio,
        pitch,
        photoUrl,
        onboarding,
        salesDraft: salesPreviewDraft,
      }),
    [name, brandName, handle, bio, pitch, photoUrl, onboarding, salesPreviewDraft],
  );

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
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px] xl:items-start">
      <div className="space-y-3">
        {!editing ? (
          <>
            <section className="rounded-2xl border border-border-soft bg-surface px-6 py-6">
              <div className="flex items-start gap-5">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-soft text-lg font-bold text-primary-soft-text">
                  {photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={photoUrl}
                      alt=""
                      className="h-full w-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    initialsFrom(name || brandName || "Coach")
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <h2
                    className="text-[22px] font-bold leading-tight tracking-[-0.02em] text-text-primary"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    {name || brandName || "Coach"}
                  </h2>
                  <p className="mt-1 truncate text-[13px] text-text-muted">
                    {[handle ? `@${handle.replace(/^@/, "")}` : null, email || null]
                      .filter(Boolean)
                      .join("  ·  ")}
                  </p>
                  {pitch ? (
                    <p className="mt-3 text-[14px] leading-relaxed text-text-secondary">
                      {pitch}
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setSaved(false);
                    setEditing(true);
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-text-secondary transition hover:bg-white/5 hover:text-text-primary"
                >
                  <Pencil size={13} />
                  Edit
                </button>
              </div>
            </section>
            {saved ? <p className="px-1 text-[13px] text-primary">Saved.</p> : null}
          </>
        ) : null}

        {!editing ? <CoachShareLink handle={coachField(coach.handle)} /> : null}

        {communityCoach ? (
          <CoachCommunityDuoPanel coach={communityCoach} embedded />
        ) : null}

        {editing ? (
          <form onSubmit={submit} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-text-primary">Edit profile</h2>
                <p className="mt-0.5 text-sm text-text-muted">
                  Update how you show up to clients and on your sales page.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setEditing(false);
                }}
                className="rounded-lg border border-border-soft px-3 py-1.5 text-sm text-text-secondary transition hover:text-text-primary"
              >
                Cancel
              </button>
            </div>

            <section className="rounded-xl border border-border-soft bg-surface p-5">
              <h2 className="text-sm font-semibold text-text-primary">Profile</h2>
              <p className="mt-1 text-sm text-text-muted">
                This is how you show up to clients in the app.
              </p>

              <div className="relative mt-5 w-fit">
                <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-primary-soft text-xl font-bold text-primary-soft-text">
                  {photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={photoUrl}
                      alt=""
                      className="h-full w-full object-cover"
                      referrerPolicy="no-referrer"
                    />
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
                onPreviewDraftChange={setSalesPreviewDraft}
                onSaved={() => setSaved(true)}
              />
            ) : null}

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
        ) : null}
      </div>

      {/* Live mobile preview */}
      <div className="xl:sticky xl:top-8">
        <CoachingClientPreview input={previewInput} />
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

/**
 * Editable version of the public sales-page fields captured during onboarding.
 * Coaches can change price, promise, who-it's-for, experience badges, etc.
 * inline here (saved via /me/onboarding) instead of re-running the wizard.
 */
function OnboardingSummary({
  handle,
  onboarding,
  onChange,
  onPreviewDraftChange,
  onSaved,
}: {
  handle: string;
  onboarding: CoachOnboardingData;
  onChange: (next: CoachOnboardingData) => void;
  onPreviewDraftChange?: (draft: SalesPagePreviewDraft) => void;
  onSaved?: () => void;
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
  const [vslUrl, setVslUrl] = useState(pub?.vsl_video_url ?? "");
  const [vslBusy, setVslBusy] = useState(false);
  const [vslError, setVslError] = useState<string | null>(null);
  const vslInputRef = useRef<HTMLInputElement>(null);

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

  useEffect(() => {
    if (!onPreviewDraftChange) return;
    const dollars = numOrNull(price);
    onPreviewDraftChange({
      promise,
      idealClient,
      proofLine,
      specialties,
      bestFor,
      certifications,
      yearsCoaching,
      yearsTraining,
      clientsHelped,
      instagram,
      tiktok,
      youtube,
      website,
      priceCents: dollars != null && dollars > 0 ? Math.round(dollars * 100) : null,
    });
  }, [
    onPreviewDraftChange,
    promise,
    idealClient,
    proofLine,
    specialties,
    bestFor,
    certifications,
    yearsCoaching,
    yearsTraining,
    clientsHelped,
    instagram,
    tiktok,
    youtube,
    website,
    price,
  ]);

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

      const nextPub: CoachPublicProfileData = {
        ...(pub ?? {}),
        one_line_promise: trimOrUndef(promise),
        ideal_client: trimOrUndef(idealClient),
        proof_line: trimOrUndef(proofLine),
        training_specialties: cleanSpecialties,
        best_for: cleanBestFor,
        certifications: cleanCerts,
        years_coaching: numOrNull(yearsCoaching),
        years_training: numOrNull(yearsTraining),
        clients_helped: numOrNull(clientsHelped),
        social_links: socialLinks,
        vsl_video_url: vslUrl.trim() || null,
      };

      const patch: CoachOnboardingUpdate = {
        coach_public_profile: nextPub,
        one_line_promise: trimOrUndef(promise),
        ideal_client: trimOrUndef(idealClient),
        specialties: cleanSpecialties,
        best_for: cleanBestFor,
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
      onSaved?.();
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

        <Field
          label="Sales video"
          hint="Optional VSL on your public page. MP4 or MOV, up to 100 MB."
        >
          <input
            ref={vslInputRef}
            type="file"
            accept="video/mp4,video/quicktime,video/x-m4v,.mp4,.mov,.m4v"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              void (async () => {
                setVslBusy(true);
                setVslError(null);
                try {
                  const res = await uploadCoachVsl(file);
                  setVslUrl(res.vsl_video_url);
                  onChange({
                    ...onboarding,
                    coach_public_profile: {
                      ...(onboarding.coach_public_profile ?? {}),
                      ...res.coach_public_profile,
                      vsl_video_url: res.vsl_video_url,
                    },
                  });
                } catch (err) {
                  setVslError(
                    err instanceof Error ? err.message : "Could not upload video.",
                  );
                } finally {
                  setVslBusy(false);
                }
              })();
            }}
          />
          {vslUrl ? (
            <div className="overflow-hidden rounded-2xl border border-border-soft bg-black/30">
              <video
                src={vslUrl}
                controls
                playsInline
                preload="metadata"
                className="aspect-video w-full bg-black object-contain"
              />
              <div className="flex flex-wrap items-center gap-2 border-t border-border-soft bg-surface px-3 py-2.5">
                <button
                  type="button"
                  disabled={vslBusy}
                  onClick={() => vslInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border-soft px-3 py-1.5 text-[12px] font-semibold text-text-primary transition hover:border-primary/40 disabled:opacity-60"
                >
                  <Video size={14} />
                  {vslBusy ? "Uploading…" : "Replace"}
                </button>
                <button
                  type="button"
                  disabled={vslBusy}
                  onClick={() => {
                    void (async () => {
                      setVslBusy(true);
                      setVslError(null);
                      try {
                        const res = await clearCoachVsl();
                        setVslUrl("");
                        onChange({
                          ...onboarding,
                          coach_public_profile: {
                            ...(onboarding.coach_public_profile ?? {}),
                            ...res.coach_public_profile,
                            vsl_video_url: null,
                          },
                        });
                      } catch (err) {
                        setVslError(
                          err instanceof Error
                            ? err.message
                            : "Could not remove video.",
                        );
                      } finally {
                        setVslBusy(false);
                      }
                    })();
                  }}
                  className="rounded-lg px-3 py-1.5 text-[12px] font-medium text-text-muted transition hover:text-red-300 disabled:opacity-60"
                >
                  Remove
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={vslBusy}
              onClick={() => vslInputRef.current?.click()}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border-soft bg-surface-muted/40 px-4 py-8 text-sm font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary disabled:opacity-60"
            >
              <Video size={18} className="text-primary" />
              {vslBusy ? "Uploading…" : "Upload sales video"}
            </button>
          )}
          {vslError ? (
            <p className="mt-2 text-[13px] text-red-400">{vslError}</p>
          ) : null}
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
