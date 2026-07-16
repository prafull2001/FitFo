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
  Camera,
  Check,
  Clock,
  Copy,
  Info,
  LogOut,
  Mail,
  MessageSquare,
  Pencil,
  Phone,
  Tag,
  Trash2,
  Video,
  X,
  type LucideIcon,
} from "lucide-react";

import { CoachingClientPreview, buildCoachSettingsPreviewInput, type SalesPagePreviewDraft } from "./CoachingClientPreview";
import { AddClientModal } from "./AddClientModal";
import { CoachCommunityDuoPanel, type DuoPanelCoach } from "./CoachCommunityDuoPanel";
import { CoachLoginScreen } from "./CoachLoginScreen";
import { findRosterClientMatch, applyWelcomeSentToClients } from "@/lib/coachPersonalWelcome";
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
  getCreatorBrain,
  fetchCohort,
  sendAutoWelcome,
  getCoachToken,
  syncCoachSessionCookie,
  deletePresaleLead,
  markCoachNotificationsRead,
  saveCoachOnboarding,
  updateClientSettings,
  updateCoachPassword,
  updateCoachProfile,
  uploadCoachAvatar,
  uploadCoachVsl,
  clearCoachVsl,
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
import { CoachOnboarding } from "./CoachOnboarding";
import { LaunchCalendarPanel } from "./LaunchCalendarPanel";
import { CreatorBrainPanel } from "./CreatorBrainPanel";
import { CoachDashboardShell } from "./dashboard/CoachDashboardShell";
import { GrowthPlaceholder } from "./dashboard/GrowthPlaceholder";
import { TodayPanel } from "./dashboard/TodayPanel";
import { ClientsPanel } from "./dashboard/ClientsPanel";
import { PlansPanel } from "./dashboard/PlansPanel";
import { InboxPanel } from "./dashboard/InboxPanel";
import { CallsPanel } from "./dashboard/CallsPanel";
import { ClientDrawer } from "./dashboard/ClientDrawer";
import { clientHealth } from "./dashboard/health";
import { nextAction } from "./dashboard/clientCells";
import type { AttentionItem } from "./dashboard/attention";
import { buildNavSections } from "./dashboard/navConfig";
import {
  normalizeProfileTabParam,
  normalizeViewParam,
  viewToSearchParam,
  type ClientProfileTab,
  type DashboardView,
} from "./dashboard/viewKeys";
import { ClientProfilePage } from "./dashboard/ClientProfilePage";
import { CoachShareLink } from "./CoachShareLink";
import { AvatarCropper } from "./AvatarCropper";
import { Field, TagInput, inputCls } from "./coachOnboardingUi";
import { normalizeImageFile } from "@/lib/normalizeImageFile";
import { LAUNCH_PIPELINE_META } from "@/lib/coaching2on1Launch";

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
  const [drawerClient, setDrawerClient] = useState<CohortClient | null>(null);
  const [fullRosterClients, setFullRosterClients] = useState<CohortClient[] | null>(null);
  const [view, setView] = useState<DashboardView>("today");
  const [search, setSearch] = useState("");
  const [creatorBrainEnabled, setCreatorBrainEnabled] = useState(false);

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
  const [programClientId, setProgramClientId] = useState<string | null>(null);
  const [programReviewClientId, setProgramReviewClientId] = useState<string | null>(null);
  const [messageClientId, setMessageClientId] = useState<string | null>(null);
  const [messageHighlightId, setMessageHighlightId] = useState<string | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profileInitialTab, setProfileInitialTab] = useState<ClientProfileTab>("overview");

  const openClientProfile = useCallback(
    async (clientId: string, tab: ClientProfileTab = "overview") => {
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
      setView("today");
      return true;
    },
    [overview?.clients],
  );

  const openPlanReview = useCallback((clientId: string) => {
    const id = clientId.trim();
    if (!id) return;
    setSelected(null);
    setSelectedLead(null);
    setProfileInitialTab("overview");
    setProgramReviewClientId(id);
    setView("plans");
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
    if (view !== "plans" && view !== "inbox") return;
    void loadAllClients();
  }, [view, loadAllClients]);

  // Resolve the initial view/client deep link from the URL exactly once, when
  // the cohort has loaded. Guarded by `deepLinkResolved` so later cohort
  // refreshes don't keep re-applying the URL and clobbering in-app navigation.
  const [deepLinkResolved, setDeepLinkResolved] = useState(false);
  useEffect(() => {
    if (!overview || deepLinkResolved || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const viewParam = params.get("view")?.trim() ?? null;
    const reviewClientId = params.get("review_client_id")?.trim();
    const normalizedView = normalizeViewParam(viewParam);
    if (normalizedView) {
      setSelected(null);
      setSelectedLead(null);
      setView(normalizedView);
      if (normalizedView === "plans" && reviewClientId) {
        setProgramReviewClientId(reviewClientId);
      }
    }
    const clientId = params.get("client_id")?.trim();
    if (clientId) {
      void openClientProfile(clientId, normalizeProfileTabParam(params.get("tab")));
    }
    setDeepLinkResolved(true);
  }, [overview, deepLinkResolved, openClientProfile]);

  // Keep the `view` query param in sync with in-app navigation (dual aliases
  // are accepted on read; we always write the canonical new key).
  useEffect(() => {
    if (!deepLinkResolved || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const canonical = viewToSearchParam(view);
    if (params.get("view") === canonical) return;
    params.set("view", canonical);
    const next = `${window.location.pathname}?${params.toString()}${window.location.hash}`;
    window.history.replaceState(null, "", next);
  }, [view, deepLinkResolved]);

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
      setView("inbox");
    },
    [markClientMessageRead],
  );

  const openClientProgramEdit = useCallback((clientId: string) => {
    const id = clientId.trim();
    if (!id) return;
    setProgramClientId(id);
    setSelected(null);
    setSelectedLead(null);
    setView("plans");
  }, []);

  // Route a client's suggested "next action" to the right surface, mirroring
  // the attention-queue priority (message/nudge → inbox, everything else →
  // the full profile).
  const runClientPrimaryAction = useCallback(
    (client: CohortClient) => {
      setDrawerClient(null);
      const action = nextAction(client);
      if (action.kind === "message" || action.kind === "nudge") {
        openClientMessage(client.id);
      } else {
        openClient(client);
      }
    },
    [openClient, openClientMessage],
  );

  // Route a Today "needs your attention" row to the relevant surface.
  const runAttentionAction = useCallback(
    (item: AttentionItem) => {
      switch (item.actionKind) {
        case "review_plan":
          setSelected(null);
          setSelectedLead(null);
          setView("plans");
          return;
        case "reply_message":
        case "resolve_billing":
          if (item.clientId) openClientMessage(item.clientId);
          return;
        case "review_flag":
        case "review_checkin":
        case "send_nudge": {
          if (!item.clientId) return;
          const match = overview?.clients.find((c) => c.id === item.clientId);
          if (match) openClient(match);
          return;
        }
        case "view_client":
          setView("growth");
          return;
        default:
          return;
      }
    },
    [openClient, openClientMessage, overview?.clients],
  );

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
            setView("profile");
            void load();
          }}
        />
      </main>
    );
  }

  const coach = overview?.coach;
  const coachName = (coach?.brand_name as string) || (coach?.name as string) || "Coach";
  const coachFirstName =
    ((coach?.name as string) || coachName).trim().split(/\s+/)[0] || "there";
  const stats = overview?.stats;
  const programsAttentionCount =
    (stats?.pending_programs ?? 0) + (stats?.nutrition_plans_needed ?? 0);
  const clientsAtRisk = useMemo(
    () =>
      (overview?.clients ?? []).filter((c) => clientHealth(c).key === "at_risk").length,
    [overview?.clients],
  );

  const navSections = buildNavSections({
    unreadMessages: stats?.unread_messages ?? 0,
    clientsAtRisk,
    plansNeedingReview: programsAttentionCount,
    brainEnabled: creatorBrainEnabled,
  });

  const notificationsNode = (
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
        setView("plans");
      }}
    />
  );

  const profileMenuNode = profileMenuOpen ? (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[72px] sm:justify-end sm:px-8 sm:pt-[72px]"
      onClick={() => setProfileMenuOpen(false)}
      role="presentation"
    >
      <div
        className="w-full max-w-[280px] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151517] shadow-2xl shadow-black/40"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="coach-profile-menu-title"
      >
        <div className="flex items-center gap-3 border-b border-white/[0.08] px-4 py-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#ff5a14] text-sm font-bold text-black">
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
            <p id="coach-profile-menu-title" className="truncate text-sm font-semibold text-[#f5f5f4]">
              {(coach?.name as string) || coachName}
            </p>
            {typeof coach?.email === "string" && coach.email ? (
              <p className="truncate text-xs text-[#71717a]">{coach.email}</p>
            ) : null}
          </div>
        </div>
        <div className="p-2">
          <button
            type="button"
            onClick={signOut}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[#a1a1aa] transition hover:bg-white/[0.05] hover:text-[#f5f5f4]"
          >
            <LogOut size={17} />
            Sign out
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <CoachDashboardShell
      coachName={coachName}
      coachPhotoUrl={coach?.photo_url as string | undefined}
      view={view}
      sections={navSections}
      onNavigate={setView}
      search={search}
      onSearchChange={setSearch}
      onAddClient={() => setShowAddClient(true)}
      notifications={notificationsNode}
      profileMenu={profileMenuNode}
      onOpenProfileMenu={() => setProfileMenuOpen(true)}
      drawer={
        <ClientDrawer
          open={drawerClient != null}
          client={drawerClient}
          onClose={() => setDrawerClient(null)}
          onOpenProfile={(client) => {
            setDrawerClient(null);
            openClient(client);
          }}
          onPrimaryAction={runClientPrimaryAction}
        />
      }
    >
      <div
        className={`mx-auto w-full ${
          view === "inbox"
            ? "h-full"
            : view === "plans" || view === "calls" || view === "brain"
              ? "max-w-none px-2 py-5 sm:px-4"
              : "max-w-6xl px-4 py-5 sm:px-6"
        }`}
      >
        {selected ? (
          <ClientProfilePage
            client={selected}
            initialTab={profileInitialTab}
            onBack={() => {
              setSelected(null);
              setProfileInitialTab("overview");
            }}
            onOpenMessage={openClientMessage}
            onBuildProgram={() => {
              setProgramClientId(selected.id);
              setSelected(null);
              setProfileInitialTab("overview");
              setView("plans");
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
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/10 border-t-[#ff5a14]" />
            <p className="text-sm text-[#71717a]">Loading your dashboard…</p>
          </div>
        ) : error ? (
          <p className="text-red-400">{error}</p>
        ) : !overview ? null : view === "today" ? (
          <div className="space-y-4">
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
            <TodayPanel
              overview={overview}
              firstName={coachFirstName}
              pendingPlanReviews={stats?.pending_programs ?? 0}
              onOpenClient={(clientId) => {
                const match = overview.clients.find((c) => c.id === clientId);
                if (match) openClient(match);
              }}
              onOpenDrawer={(client) => setDrawerClient(client)}
              onAttentionAction={runAttentionAction}
              onGoCalls={() => setView("calls")}
            />
          </div>
        ) : view === "clients" ? (
          <div className="space-y-4">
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
            <ClientsPanel
              clients={filteredClients}
              totalClients={clientCount}
              hasMoreClients={overview.clients_pagination?.has_more ?? false}
              loadingMoreClients={loadingMoreClients}
              onLoadMoreClients={() => void loadMoreClients()}
              onOpenProfile={openClient}
              onOpenDrawer={(client) => setDrawerClient(client)}
            />
          </div>
        ) : view === "plans" ? (
          <PlansPanel
            clients={rosterForPrograms}
            initialClientId={programClientId}
            initialReviewClientId={programReviewClientId}
            onInitialReviewHandled={() => setProgramReviewClientId(null)}
            onInitialClientHandled={() => setProgramClientId(null)}
            onPlanReviewResolved={markPlanReviewCleared}
            onNutritionPlanCreated={markNutritionPlanCreated}
            onOpenClientMessage={openClientMessage}
          />
        ) : view === "inbox" ? (
          <InboxPanel
            clients={rosterForPrograms}
            onAddClient={() => setShowAddClient(true)}
            initialClientId={messageClientId}
            initialMessageId={messageHighlightId}
            onInitialMessageHandled={() => setMessageHighlightId(null)}
            onInitialClientHandled={() => setMessageClientId(null)}
            onClientUnreadCleared={markClientMessageRead}
            onOpenClientProgram={openClientProgramEdit}
            onOpenClientProfile={(clientId) => void openClientProfile(clientId, "overview")}
            onOpenClientCheckIns={(clientId) => void openClientProfile(clientId, "checkins")}
          />
        ) : view === "calls" ? (
          <CallsPanel coachId={overview.coach.id} />
        ) : view === "brain" ? (
          <CreatorBrainPanel />
        ) : view === "growth" ? (
          <GrowthPlaceholder />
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

      {showAddClient ? (
        <AddClientModal
          existingProfileIds={linkedProfileIds}
          onClose={() => setShowAddClient(false)}
          onAdded={() => void load()}
        />
      ) : null}
    </CoachDashboardShell>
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
  onOpenClient?: (clientId: string, tab?: ClientProfileTab) => void;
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
                      onOpenClient(clientId, "workouts");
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
  initialTab = "intake",
}: {
  client: CohortClient;
  onBack: () => void;
  onBuildProgram?: () => void;
  initialTab?: ProfileTab;
}) {
  const [data, setData] = useState<ClientDeepDive | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ProfileTab>(initialTab);
  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string | null>(null);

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
        {onBuildProgram ? (
          <button
            type="button"
            onClick={onBuildProgram}
            className="rounded-[13px] bg-primary px-4 py-2.5 text-sm font-bold text-black transition hover:bg-primary-bright"
          >
            Build program
          </button>
        ) : null}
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
      <div className="space-y-4">
        <CoachShareLink handle={coachField(coach.handle)} />

        {!editing ? (
          <>
            <section className="rounded-xl border border-border-soft bg-surface p-5">
              <div className="flex flex-wrap items-start gap-5">
                <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-soft text-xl font-bold text-primary-soft-text">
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
                  <h2 className="text-lg font-semibold text-text-primary">
                    {name || brandName || "Coach"}
                  </h2>
                  {handle ? (
                    <p className="mt-0.5 text-sm text-text-muted">@{handle.replace(/^@/, "")}</p>
                  ) : null}
                  {pitch ? (
                    <p className="mt-2 text-sm leading-relaxed text-text-secondary">{pitch}</p>
                  ) : (
                    <p className="mt-2 text-sm text-text-muted">No pitch yet.</p>
                  )}
                  {email ? (
                    <p className="mt-2 text-xs text-text-muted">{email}</p>
                  ) : null}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setSaved(false);
                  setEditing(true);
                }}
                className="mt-5 inline-flex items-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-4 py-2.5 text-sm font-semibold text-text-primary transition hover:border-primary/40 hover:text-primary"
              >
                <Pencil size={15} />
                Edit profile
              </button>
            </section>
            {saved ? <p className="text-sm text-primary">Saved.</p> : null}
          </>
        ) : null}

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
