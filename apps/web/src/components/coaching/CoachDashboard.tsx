"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Bell,
  Check,
  Clock,
  Copy,
  CreditCard,
  Info,
  LogOut,
  Mail,
  MessageSquare,
  Phone,
  Settings2,
  Tag,
  Trash2,
  type LucideIcon,
} from "lucide-react";

import { AddClientModal } from "./AddClientModal";
import { clearCoachMessageCaches } from "./CoachMessagesPanel";
import { ImportClientsWizard } from "./ImportClientsWizard";
import { CoachLoginScreen } from "./CoachLoginScreen";
import { findRosterClientMatch, applyWelcomeSentToClients } from "@/lib/coachPersonalWelcome";
import { normalizeClientDisplayName } from "@/lib/clientDisplayName";
import { formatPresaleAudienceQuizRows } from "@/lib/presaleAudienceQuiz";
import { ClientNurturePanel } from "./ClientNurturePanel";
import { ClientOutreachPanel } from "./ClientOutreachPanel";

import {
  CoachingApiError,
  clearCoachToken,
  coachLogin,
  chargePresaleLaunch,
  fetchClientDeepDive,
  getCreatorBrain,
  fetchCohort,
  fetchLeadPaymentHistory,
  sendAutoWelcome,
  backfillMissingClientPlans,
  getCoachToken,
  syncCoachSessionCookie,
  deletePresaleLead,
  downloadClientsExport,
  markCoachNotificationsRead,
  type CoachNotification,
  type CohortClient,
  type CohortLead,
  type CohortOverview,
  type LeadPaymentHistoryItem,
  type PresaleCardRepairLink,
} from "@/lib/coachingApi";
import {
  canLaunchSms,
  launchSmsHref,
  leadDisplayName,
  leadHasCardOnFile,
  leadPaymentOnHold,
  realLeadPhone,
} from "@/lib/coaching2on1Launch";
import { CoachOnboarding } from "./CoachOnboarding";
import { LaunchCalendarPanel } from "./LaunchCalendarPanel";
import { CoachDashboardShell } from "./dashboard/CoachDashboardShell";
import { BrainPanel } from "./dashboard/BrainPanel";
import { GrowthPanel } from "./dashboard/GrowthPanel";
import { CoachPayoutsPanel } from "./CoachPayoutsPanel";
import { MarketingMaterialsPanel } from "./dashboard/MarketingMaterialsPanel";
import { LandingEditorPanel } from "./dashboard/LandingEditorPanel";
import { ProfilePanel } from "./dashboard/ProfilePanel";
import { TodayPanel } from "./dashboard/TodayPanel";
import { ClientsPanel } from "./dashboard/ClientsPanel";
import { CheckInsPanel, clientCanCheckIn } from "./dashboard/CheckInsPanel";
import { PlansPanel } from "./dashboard/PlansPanel";
import { InboxPanel } from "./dashboard/InboxPanel";
import type { DirectReplyState } from "./dashboard/inboxStatus";
import { CallsPanel } from "./dashboard/CallsPanel";
import { SchedulePanel } from "./dashboard/SchedulePanel";
import { ClientDrawer } from "./dashboard/ClientDrawer";
import { clientHealth } from "./dashboard/health";
import { nextAction } from "./dashboard/clientCells";
import type { AttentionItem } from "./dashboard/attention";
import { buildNavSections } from "./dashboard/navConfig";
import { ClientsSectionTabs } from "./dashboard/ClientsSectionTabs";
import {
  readDashboardLocation,
  writeDashboardLocation,
  type ClientProfileTab,
  type DashboardView,
} from "./dashboard/viewKeys";
import { ClientProfilePage } from "./dashboard/ClientProfilePage";
import { LAUNCH_PIPELINE_META } from "@/lib/coaching2on1Launch";
import { prettify } from "./dashboard/profileFormat";

const CLIENTS_PAGE_SIZE = 25;

/** Known lead `source` values → coach-facing labels. */
const LEAD_SOURCE_LABELS: Record<string, string> = {
  storefront_reserve: "Storefront reserve",
  storefront: "Storefront",
  waitlist: "Waitlist",
  "jacob-and-nuno": "Jacob & Nuno",
  "2on1-presale": "2:1 presale",
  "2on1_presale": "2:1 presale",
  sms: "SMS",
  manual: "Manual",
  referral: "Referral",
  webinar: "Webinar signup",
  live: "Webinar signup",
  live_stream: "Webinar signup",
  "live-rsvp": "Webinar signup",
};

function formatLeadSource(raw: string | null | undefined): string | null {
  const key = (raw || "").trim().toLowerCase();
  if (!key) return null;
  return LEAD_SOURCE_LABELS[key] ?? prettify(key);
}

function formatLeadPhone(raw: string | null | undefined): string | null {
  const v = (raw || "").trim();
  if (!v || v.toLowerCase().startsWith("no-phone:")) return null;
  const digits = v.replace(/\D/g, "");
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return v;
}

function sameInstant(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const left = new Date(a).getTime();
  const right = new Date(b).getTime();
  return Number.isFinite(left) && Number.isFinite(right) && left === right;
}

function clientLabel(c: {
  preferred_name?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
}): string {
  return normalizeClientDisplayName({ ...c, fallback: "Unnamed" });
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
  if (
    (client.unread_message_count ?? 0) === 0 &&
    client.pending_message_preview == null &&
    client.pending_message_at == null
  ) {
    return client;
  }
  return {
    ...client,
    unread_message_count: 0,
    pending_message_preview: null,
    pending_message_at: null,
  };
}

function clearClientAwaitingCoachReply<T extends CohortClient>(client: T): T {
  return {
    ...clearClientMessageUnread(client),
    awaiting_coach_reply: false,
    awaiting_coach_reply_preview: null,
    awaiting_coach_reply_at: null,
  };
}

function mapClientCoachReplied<T extends CohortClient>(
  clients: T[],
  clientId: string,
): T[] {
  return clients.map((client) =>
    client.id === clientId ? clearClientAwaitingCoachReply(client) : client,
  );
}

function mapClientMessageUnreadCleared<T extends CohortClient>(
  clients: T[],
  clientId: string,
): T[] {
  let changed = false;
  const next = clients.map((client) => {
    if (client.id !== clientId) return client;
    const cleared = clearClientMessageUnread(client);
    if (cleared !== client) changed = true;
    return cleared;
  });
  return changed ? next : clients;
}

function mapClientReplyState<T extends CohortClient>(
  clients: T[],
  clientId: string,
  state: DirectReplyState,
): T[] {
  let changed = false;
  const next = clients.map((client) => {
    if (client.id !== clientId) return client;
    const preview = state.awaiting ? state.preview : null;
    const at = state.awaiting ? state.at : null;
    if (
      client.awaiting_coach_reply === state.awaiting &&
      (client.awaiting_coach_reply_preview ?? null) === preview &&
      (client.awaiting_coach_reply_at ?? null) === at &&
      (!state.at || client.last_direct_message_at === state.at)
    ) {
      return client;
    }
    changed = true;
    return {
      ...client,
      awaiting_coach_reply: state.awaiting,
      awaiting_coach_reply_preview: preview,
      awaiting_coach_reply_at: at,
      last_direct_message_at: state.at || client.last_direct_message_at,
    };
  });
  return changed ? next : clients;
}

function mergeFreshInboxState<T extends CohortClient>(
  clients: T[],
  freshClients: CohortClient[],
): T[] {
  const freshById = new Map(freshClients.map((client) => [client.id, client]));
  let changed = false;
  const next = clients.map((client) => {
    const fresh = freshById.get(client.id);
    if (!fresh) return client;
    const patch = {
      unread_message_count: fresh.unread_message_count,
      pending_message_preview: fresh.pending_message_preview,
      pending_message_at: fresh.pending_message_at,
      awaiting_coach_reply: fresh.awaiting_coach_reply,
      awaiting_coach_reply_preview: fresh.awaiting_coach_reply_preview,
      awaiting_coach_reply_at: fresh.awaiting_coach_reply_at,
      last_direct_message_at: fresh.last_direct_message_at,
    };
    if (
      client.unread_message_count === patch.unread_message_count &&
      client.pending_message_preview === patch.pending_message_preview &&
      client.pending_message_at === patch.pending_message_at &&
      client.awaiting_coach_reply === patch.awaiting_coach_reply &&
      client.awaiting_coach_reply_preview === patch.awaiting_coach_reply_preview &&
      client.awaiting_coach_reply_at === patch.awaiting_coach_reply_at &&
      client.last_direct_message_at === patch.last_direct_message_at
    ) {
      return client;
    }
    changed = true;
    return { ...client, ...patch };
  });
  return changed ? next : clients;
}

type InboxStatePatch = Partial<
  Pick<
    CohortClient,
    | "unread_message_count"
    | "pending_message_preview"
    | "pending_message_at"
    | "awaiting_coach_reply"
    | "awaiting_coach_reply_preview"
    | "awaiting_coach_reply_at"
    | "last_direct_message_at"
  >
>;

function applyInboxStatePatches<T extends CohortClient>(
  clients: T[],
  patches: ReadonlyMap<
    string,
    { version: number; patch: InboxStatePatch }
  >,
  afterVersion: number,
): T[] {
  let changed = false;
  const next = clients.map((client) => {
    const entry = patches.get(client.id);
    if (!entry || entry.version <= afterVersion) return client;
    changed = true;
    return { ...client, ...entry.patch };
  });
  return changed ? next : clients;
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
  const loadingAllClientsRef = useRef(false);
  const refreshingInboxRosterRef = useRef(false);
  const inboxRefreshOffsetRef = useRef(0);
  const inboxStateVersionRef = useRef(0);
  const inboxStatePatchesRef = useRef(
    new Map<string, { version: number; patch: InboxStatePatch }>(),
  );
  const directReplyStateRef = useRef(new Map<string, string>());
  const backfillPlansRanRef = useRef(false);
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
  const [addClientMethod, setAddClientMethod] = useState<"hub" | "code">("hub");
  const openAddClient = useCallback((method: "hub" | "code" = "hub") => {
    setAddClientMethod(method);
    setShowAddClient(true);
  }, []);
  const [exportingClients, setExportingClients] = useState(false);
  const handleExportClients = useCallback(async () => {
    if (exportingClients) return;
    setExportingClients(true);
    setError(null);
    try {
      await downloadClientsExport();
    } catch (err) {
      setError(
        err instanceof CoachingApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not export clients",
      );
    } finally {
      setExportingClients(false);
    }
  }, [exportingClients]);
  const [showImportClients, setShowImportClients] = useState(false);
  const [programClientId, setProgramClientId] = useState<string | null>(null);
  const [programReviewClientId, setProgramReviewClientId] = useState<string | null>(null);
  const clearProgramClientId = useCallback(() => setProgramClientId(null), []);
  const clearProgramReviewClientId = useCallback(() => setProgramReviewClientId(null), []);
  const [messageClientId, setMessageClientId] = useState<string | null>(null);
  /** Survives leaving inbox (program/profile) so the thread reopens on return. */
  const [lastInboxClientId, setLastInboxClientId] = useState<string | null>(null);
  const [messageRoomId, setMessageRoomId] = useState<string | null>(null);
  const [messageHighlightId, setMessageHighlightId] = useState<string | null>(null);
  /** Set when the inbox sends the coach to Schedule with a client preselected. */
  const [scheduleClientId, setScheduleClientId] = useState<string | null>(null);
  /** Scheduled calls still waiting on a client to confirm (nav badge). */
  const [scheduleAwaitingClient, setScheduleAwaitingClient] = useState(0);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const [profileInitialTab, setProfileInitialTab] = useState<ClientProfileTab>("overview");
  /** Skip URL writes while applying browser Back/Forward. */
  const applyingHistoryRef = useRef(false);

  const openClientProfile = useCallback(
    async (
      clientId: string,
      tab: ClientProfileTab = "overview",
      history: "push" | "replace" | "none" = "push",
    ) => {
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
      setView("clients");
      if (history !== "none" && !applyingHistoryRef.current) {
        writeDashboardLocation(
          { view: "clients", clientId: match.id, tab },
          history,
        );
      }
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
    if (!applyingHistoryRef.current) {
      writeDashboardLocation({ view: "plans", reviewClientId: id }, "push");
    }
  }, []);

  const load = useCallback(async (mode: "initial" | "refresh" = "initial") => {
    if (mode === "refresh") {
      setLoading(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      // Always hydrate roster without the JN lead merge — that path alone can
      // exceed the old 20s gateway budget. Growth leads load via leads_only.
      const data = await fetchCohort({
        limit: CLIENTS_PAGE_SIZE,
        offset: 0,
        with_leads: false,
      });
      // Keep prior Growth leads visible while the lean leads_only fetch runs.
      setOverview((prev) =>
        prev?.leads?.length
          ? {
              ...data,
              leads: prev.leads,
              stats: {
                ...data.stats,
                leads: prev.stats.leads,
                ...(prev.stats.launch ? { launch: prev.stats.launch } : {}),
                coaching_price_cents:
                  prev.stats.coaching_price_cents ?? data.stats.coaching_price_cents,
              },
            }
          : data,
      );
      loadingAllClientsRef.current = false;
      setFullRosterClients(null);
      void fetchCohort({ leads_only: true })
        .then((withLeads) => {
          setOverview((prev) =>
            prev
              ? {
                  ...prev,
                  leads: withLeads.leads,
                  stats: {
                    ...prev.stats,
                    leads: withLeads.stats.leads,
                    coaching_price_cents:
                      withLeads.stats.coaching_price_cents ?? prev.stats.coaching_price_cents,
                    ...(withLeads.stats.launch ? { launch: withLeads.stats.launch } : {}),
                  },
                }
              : withLeads,
          );
        })
        .catch(() => undefined);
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
      if (!backfillPlansRanRef.current) {
        backfillPlansRanRef.current = true;
        void backfillMissingClientPlans()
          .then((result) => {
            if ((result.queued ?? 0) > 0) {
              void load("refresh");
            }
          })
          .catch(() => undefined);
      }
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
        with_leads: false,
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
    if (fullRosterClients || loadingAllClientsRef.current) return;
    if (!overview) return;
    if (!overview.clients_pagination?.has_more) {
      setFullRosterClients(overview.clients ?? []);
      return;
    }
    loadingAllClientsRef.current = true;
    const inboxStateVersion = inboxStateVersionRef.current;
    try {
      // Page through the roster instead of one giant unpaginated call (that
      // often timed out on large Jacob/Nuno launch lists and silently left
      // inbox stuck on the first 25 — so “jackson” search found nobody).
      const pageSize = 100;
      const merged: CohortClient[] = [];
      const seen = new Set<string>();
      let offset = 0;
      let hasMore = true;
      let guard = 0;
      while (hasMore && guard < 50) {
        guard += 1;
        const page = await fetchCohort({
          limit: pageSize,
          offset,
          with_leads: false,
        });
        for (const client of page.clients ?? []) {
          if (seen.has(client.id)) continue;
          seen.add(client.id);
          merged.push(client);
        }
        hasMore = Boolean(page.clients_pagination?.has_more);
        offset = merged.length;
        if ((page.clients?.length ?? 0) < pageSize) hasMore = false;
      }
      const safeMerged = applyInboxStatePatches(
        merged,
        inboxStatePatchesRef.current,
        inboxStateVersion,
      );
      setFullRosterClients(safeMerged);
      setOverview((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          clients: mergeFreshInboxState(prev.clients, safeMerged),
          clients_pagination: {
            total: safeMerged.length,
            limit: safeMerged.length,
            offset: 0,
            has_more: false,
          },
        };
      });
    } catch {
      /* programs/messages fall back to the paginated slice */
    } finally {
      loadingAllClientsRef.current = false;
    }
  }, [fullRosterClients, overview]);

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
    const loc = readDashboardLocation();
    if (loc.clientId) {
      void openClientProfile(loc.clientId, loc.tab ?? "overview", "none");
    } else {
      setSelected(null);
      setSelectedLead(null);
      setView(loc.view);
      if (loc.view === "plans" && loc.reviewClientId) {
        setProgramReviewClientId(loc.reviewClientId);
      }
      // Normalize aliases (messages→inbox, etc.) without adding a history entry.
      writeDashboardLocation(
        {
          view: loc.view,
          reviewClientId: loc.view === "plans" ? loc.reviewClientId : null,
          section: loc.view === "profile" ? loc.section : null,
          stripe: loc.view === "profile" ? loc.stripe : null,
        },
        "replace",
      );
    }
    setDeepLinkResolved(true);
  }, [overview, deepLinkResolved, openClientProfile]);

  // Browser Back / Forward — restore dashboard location from the URL instead
  // of leaving the coach app entirely.
  useEffect(() => {
    if (!deepLinkResolved || typeof window === "undefined") return;

    const onPopState = () => {
      const loc = readDashboardLocation();
      applyingHistoryRef.current = true;
      void (async () => {
        try {
          if (loc.clientId) {
            setProgramReviewClientId(null);
            setProgramClientId(null);
            await openClientProfile(loc.clientId, loc.tab ?? "overview", "none");
            return;
          }
          setSelected(null);
          setSelectedLead(null);
          setProfileInitialTab("overview");
          setProgramClientId(null);
          if (loc.view === "inbox") {
            setMessageClientId((prev) => prev ?? lastInboxClientId);
          } else {
            setMessageClientId(null);
            setMessageRoomId(null);
            setMessageHighlightId(null);
          }
          setView(loc.view);
          setProgramReviewClientId(
            loc.view === "plans" && loc.reviewClientId ? loc.reviewClientId : null,
          );
        } finally {
          queueMicrotask(() => {
            applyingHistoryRef.current = false;
          });
        }
      })();
    };

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [deepLinkResolved, lastInboxClientId, openClientProfile]);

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
    clearCoachMessageCaches();
    clearCoachToken();
    setAuthPhase("signed_out");
    setOverview(null);
    setFullRosterClients(null);
    setSelected(null);
    setSelectedLead(null);
  };

  const rosterForPrograms = fullRosterClients ?? overview?.clients ?? [];

  const recordInboxStatePatch = useCallback(
    (clientId: string, patch: InboxStatePatch) => {
      const version = inboxStateVersionRef.current + 1;
      inboxStateVersionRef.current = version;
      const previous = inboxStatePatchesRef.current.get(clientId);
      inboxStatePatchesRef.current.set(clientId, {
        version,
        patch: { ...previous?.patch, ...patch },
      });
    },
    [],
  );

  const openClient = useCallback((client: CohortClient) => {
    setSelectedLead(null);
    setSelected(client);
    setProfileInitialTab("overview");
    setView("clients");
    if (!applyingHistoryRef.current) {
      writeDashboardLocation(
        { view: "clients", clientId: client.id, tab: "overview" },
        "push",
      );
    }
  }, []);

  const markClientMessageRead = useCallback((clientId: string) => {
    recordInboxStatePatch(clientId, {
      unread_message_count: 0,
      pending_message_preview: null,
      pending_message_at: null,
    });
    setOverview((prev) => {
      if (!prev) return prev;
      const cleared = prev.clients.find((client) => client.id === clientId);
      const clearedCount = cleared?.unread_message_count ?? 0;
      const nextUnread = Math.max(0, (prev.stats?.unread_messages ?? 0) - clearedCount);
      const clients = mapClientMessageUnreadCleared(prev.clients, clientId);
      if (clients === prev.clients && clearedCount === 0) return prev;
      return {
        ...prev,
        clients,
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
  }, [recordInboxStatePatch]);

  const markCoachRepliedToClient = useCallback((clientId: string) => {
    recordInboxStatePatch(clientId, {
      unread_message_count: 0,
      pending_message_preview: null,
      pending_message_at: null,
      awaiting_coach_reply: false,
      awaiting_coach_reply_preview: null,
      awaiting_coach_reply_at: null,
    });
    setOverview((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        clients: mapClientCoachReplied(prev.clients, clientId),
      };
    });
    setFullRosterClients((prev) =>
      prev ? mapClientCoachReplied(prev, clientId) : prev,
    );
  }, [recordInboxStatePatch]);

  const syncClientReplyState = useCallback(
    (clientId: string, state: DirectReplyState) => {
      const signature = JSON.stringify(state);
      if (directReplyStateRef.current.get(clientId) !== signature) {
        directReplyStateRef.current.set(clientId, signature);
        recordInboxStatePatch(clientId, {
          awaiting_coach_reply: state.awaiting,
          awaiting_coach_reply_preview: state.awaiting ? state.preview : null,
          awaiting_coach_reply_at: state.awaiting ? state.at : null,
          ...(state.at ? { last_direct_message_at: state.at } : {}),
        });
      }
      setOverview((prev) => {
        if (!prev) return prev;
        const clients = mapClientReplyState(prev.clients, clientId, state);
        return clients === prev.clients ? prev : { ...prev, clients };
      });
      setFullRosterClients((prev) =>
        prev ? mapClientReplyState(prev, clientId, state) : prev,
      );
    },
    [recordInboxStatePatch],
  );

  const refreshInboxRosterState = useCallback(async () => {
    if (refreshingInboxRosterRef.current || loadingAllClientsRef.current) return;
    const rosterCount = fullRosterClients?.length ?? overview?.clients.length ?? 0;
    if (rosterCount === 0) return;
    refreshingInboxRosterRef.current = true;
    const stateVersion = inboxStateVersionRef.current;
    const pageSize = Math.min(100, Math.max(CLIENTS_PAGE_SIZE, rosterCount));
    const offset =
      inboxRefreshOffsetRef.current < rosterCount
        ? inboxRefreshOffsetRef.current
        : 0;
    try {
      const page = await fetchCohort({
        limit: pageSize,
        offset,
        with_leads: false,
      });
      if (stateVersion !== inboxStateVersionRef.current) return;
      setOverview((prev) => {
        if (!prev) return prev;
        const clients = mergeFreshInboxState(prev.clients, page.clients);
        const refreshedWholeRoster =
          offset === 0 && !page.clients_pagination?.has_more;
        const unreadMessages = refreshedWholeRoster
          ? page.stats?.unread_messages ?? prev.stats?.unread_messages
          : prev.stats?.unread_messages;
        const stats =
          prev.stats && unreadMessages !== prev.stats.unread_messages
            ? { ...prev.stats, unread_messages: unreadMessages }
            : prev.stats;
        return clients === prev.clients && stats === prev.stats
          ? prev
          : { ...prev, clients, stats };
      });
      setFullRosterClients((prev) =>
        prev ? mergeFreshInboxState(prev, page.clients) : prev,
      );
      // Large rosters refresh one bounded page at a time so every client stays
      // live without turning the inbox into a full-roster query every 30s.
      inboxRefreshOffsetRef.current =
        page.clients_pagination?.has_more && page.clients.length > 0
          ? offset + page.clients.length
          : 0;
    } catch {
      /* Keep the current queue; the next poll or window focus retries. */
    } finally {
      refreshingInboxRosterRef.current = false;
    }
  }, [fullRosterClients?.length, overview?.clients.length]);

  useEffect(() => {
    if (view !== "inbox" || !overview?.coach?.id) return;
    const onFocus = () => void refreshInboxRosterState();
    const timer = window.setInterval(onFocus, 30_000);
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [overview?.coach?.id, refreshInboxRosterState, view]);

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
      setLastInboxClientId(clientId);
      setMessageRoomId(null);
      setMessageHighlightId(messageId ?? null);
      setSelected(null);
      setSelectedLead(null);
      setView("inbox");
      if (!applyingHistoryRef.current) {
        writeDashboardLocation({ view: "inbox" }, "push");
      }
    },
    [markClientMessageRead],
  );

  const [programEditorTab, setProgramEditorTab] = useState<
    "workout" | "cardio" | "nutrition" | null
  >(null);

  const openClientProgramEdit = useCallback(
    (clientId: string, editorTab: "workout" | "cardio" | "nutrition" = "workout") => {
      const id = clientId.trim();
      if (!id) return;
      // Prefer the pending plan-review job so Plans opens the two-stage
      // Program → Nutrition editor (not a bare workout-only draft).
      setProgramReviewClientId(id);
      setProgramClientId(null);
      setProgramEditorTab(editorTab === "workout" ? null : editorTab);
      // Keep the DM selected so returning to inbox reopens this thread.
      setMessageClientId(id);
      setLastInboxClientId(id);
      setSelected(null);
      setSelectedLead(null);
      setView("plans");
      if (!applyingHistoryRef.current) {
        writeDashboardLocation({ view: "plans", reviewClientId: id }, "push");
      }
    },
    [],
  );

  const navigateDashboard = useCallback(
    (next: DashboardView) => {
      setSelected(null);
      setSelectedLead(null);
      setProfileInitialTab("overview");
      setDrawerClient(null);
      setProgramClientId(null);
      setProgramReviewClientId(null);
      setProgramEditorTab(null);
      if (next === "inbox") {
        setMessageClientId((prev) => prev ?? lastInboxClientId);
      } else {
        setMessageClientId(null);
        setMessageRoomId(null);
        setMessageHighlightId(null);
      }
      setView(next);
      if (!applyingHistoryRef.current) {
        writeDashboardLocation({ view: next }, "push");
      }
    },
    [lastInboxClientId],
  );

  const leaveClientProfile = useCallback(() => {
    setSelected(null);
    setSelectedLead(null);
    setProfileInitialTab("overview");
    setView("clients");
    if (!applyingHistoryRef.current) {
      writeDashboardLocation({ view: "clients" }, "push");
    }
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
          if (item.clientId) {
            openClientProgramEdit(item.clientId);
          } else {
            navigateDashboard("plans");
          }
          return;
        case "reply_message":
          if (item.clientId) openClientMessage(item.clientId);
          return;
        case "resolve_billing": {
          if (!item.clientId) return;
          const match = overview?.clients.find((client) => client.id === item.clientId);
          if (match) openClient(match);
          return;
        }
        case "send_nudge": {
          // Open the inbox thread with nudge recommendations — not the profile.
          if (item.clientId) openClientMessage(item.clientId);
          return;
        }
        case "review_flag":
        case "review_checkin": {
          if (!item.clientId) return;
          const match = overview?.clients.find((c) => c.id === item.clientId);
          if (match) openClient(match);
          return;
        }
        case "view_client":
          navigateDashboard("growth");
          return;
        default:
          return;
      }
    },
    [
      navigateDashboard,
      openClient,
      openClientMessage,
      openClientProgramEdit,
      overview?.clients,
    ],
  );

  useEffect(() => {
    if (!profileMenuOpen) return;
    const menu = profileMenuRef.current;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusableSelector =
      'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';
    menu?.querySelector<HTMLElement>(focusableSelector)?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setProfileMenuOpen(false);
        return;
      }
      if (event.key !== "Tab" || !menu) return;
      const focusable = Array.from(
        menu.querySelectorAll<HTMLElement>(focusableSelector),
      ).filter((element) => !element.hasAttribute("disabled"));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previouslyFocused?.focus();
    };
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
  /** 1:1 check-in eligible total (excludes community / paused / unlinked). */
  const checkinEligibleCount = useMemo(() => {
    const stats = overview?.stats;
    if (
      typeof stats?.missing_checkins_today === "number" &&
      typeof stats?.checked_in_today === "number"
    ) {
      return Math.max(0, stats.missing_checkins_today + stats.checked_in_today);
    }
    return (overview?.clients ?? []).filter(clientCanCheckIn).length;
  }, [overview?.stats, overview?.clients]);

  const linkedProfileIds = useMemo(() => {
    const ids = new Set<string>();
    for (const client of overview?.clients ?? []) {
      if (client.profile_id) ids.add(client.profile_id);
    }
    return ids;
  }, [overview?.clients]);

  const clientsAtRisk = useMemo(
    () =>
      (overview?.clients ?? []).filter((c) => clientHealth(c).key === "at_risk").length,
    [overview?.clients],
  );

  // Same rule as CheckInsPanel: linked 1:1 clients only (not community / paused).
  const missingDailyLogs = useMemo(() => {
    const stats = overview?.stats;
    if (typeof stats?.missing_checkins_today === "number") {
      return Math.max(0, stats.missing_checkins_today);
    }
    const roster = overview?.clients ?? [];
    const hasMore = overview?.clients_pagination?.has_more ?? false;
    if (!hasMore) {
      return roster.filter(
        (c) =>
          Boolean(String(c.profile_id || "").trim()) &&
          (c.status || "").toLowerCase() !== "paused" &&
          (c.client_type || "one_on_one") !== "community" &&
          !(c.daily_log_today || c.checked_in_today),
      ).length;
    }
    return Math.max(0, (stats?.active_clients ?? 0) - (stats?.checked_in_today ?? 0));
  }, [overview?.stats, overview?.clients, overview?.clients_pagination?.has_more]);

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
  const coachPhotoUrl =
    (typeof coach?.photo_url === "string" && coach.photo_url.trim()) ||
    (typeof overview?.creator?.avatar_url === "string" && overview.creator.avatar_url.trim()) ||
    null;
  const stats = overview?.stats;
  // Match the Plans "Needs review" queue — not missing nutrition plans.
  const plansNeedingReview = stats?.pending_programs ?? 0;

  const navSections = buildNavSections({
    unreadMessages: stats?.unread_messages ?? 0,
    clientsAtRisk,
    plansNeedingReview,
    missingDailyLogs,
    callsAwaitingClient: scheduleAwaitingClient,
    brainEnabled: creatorBrainEnabled,
  });

  const notificationsNode = (
    <NotificationsBell
      items={overview?.notifications ?? []}
      unread={overview?.notifications_unread ?? 0}
      onViewClients={() => navigateDashboard("clients")}
      onOpenMessage={openClientMessage}
      onOpenClient={(clientId, tab = "checkins") => {
        void openClientProfile(clientId, tab);
      }}
      onOpenPlanReview={openPlanReview}
      onViewPrograms={() => navigateDashboard("plans")}
    />
  );

  const profileMenuNode = profileMenuOpen ? (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[84px] sm:justify-end sm:px-8 sm:pt-[84px]"
      onClick={() => setProfileMenuOpen(false)}
      role="presentation"
    >
      <div
        ref={profileMenuRef}
        className="w-full max-w-[280px] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151517] shadow-2xl shadow-black/40"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="coach-profile-menu-title"
      >
        <div className="flex items-center gap-3 border-b border-white/[0.08] px-4 py-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#ff5a14] text-sm font-bold text-black">
            {coachPhotoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={coachPhotoUrl}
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
              <p className="truncate text-xs text-[#9a9aa4]">{coach.email}</p>
            ) : null}
          </div>
        </div>
        <div className="p-2">
          <button
            type="button"
            onClick={() => {
              setProfileMenuOpen(false);
              navigateDashboard("profile");
            }}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[#d4d4d8] transition hover:bg-white/[0.06] hover:text-[#f5f5f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/60"
          >
            <Settings2 size={17} />
            Profile & settings
          </button>
          <button
            type="button"
            onClick={signOut}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[#a1a1aa] transition hover:bg-white/[0.05] hover:text-[#f5f5f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/60"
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
      coachPhotoUrl={coachPhotoUrl ?? undefined}
      view={view}
      sections={navSections}
      onNavigate={navigateDashboard}
      notifications={notificationsNode}
      profileMenu={profileMenuNode}
      profileMenuOpen={profileMenuOpen}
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
          view === "inbox" || view === "landing"
            ? "h-full"
            : view === "today"
              ? "max-w-[1320px] px-4 py-6 sm:px-6 lg:px-8"
            : selected ||
                view === "plans" ||
                view === "calls" ||
                view === "webinars" ||
                view === "brain" ||
                view === "growth" ||
                view === "materials"
              ? "max-w-none px-2 py-5 sm:px-4"
              : "max-w-6xl px-4 py-5 sm:px-6"
        }`}
      >
        {selected ? (
          <ClientProfilePage
            client={selected}
            initialTab={profileInitialTab}
            onBack={leaveClientProfile}
            onOpenMessage={openClientMessage}
            onBuildProgram={() => openClientProgramEdit(selected.id)}
            onAssignCardio={() => openClientProgramEdit(selected.id, "cardio")}
            onUpdated={(clientId, patch) => {
              setSelected((prev) =>
                prev && prev.id === clientId ? { ...prev, ...patch } : prev,
              );
              setOverview((prev) => {
                if (!prev) return prev;
                return {
                  ...prev,
                  clients: prev.clients.map((c) =>
                    c.id === clientId ? { ...c, ...patch } : c,
                  ),
                };
              });
              setFullRosterClients((prev) =>
                prev
                  ? prev.map((c) => (c.id === clientId ? { ...c, ...patch } : c))
                  : prev,
              );
            }}
            onDeleted={(clientId) => {
              setSelected(null);
              setProfileInitialTab("overview");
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
              // Confirm against server — catches entitlement/sibling rows that
              // used to bring the client back on the next refresh.
              void load("refresh");
            }}
          />
        ) : selectedLead ? (
          <LeadProfileScreen
            lead={selectedLead}
            onBack={() => setSelectedLead(null)}
            onRefreshLead={async () => {
              const next = await fetchCohort({ leads_only: true });
              setOverview(next);
              const updated = (next.leads || []).find((l) => l.id === selectedLead.id);
              if (updated) setSelectedLead(updated);
            }}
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
            <p className="text-sm text-[#9a9aa4]">Loading your dashboard…</p>
          </div>
        ) : error ? (
          <p className="text-red-400">{error}</p>
        ) : !overview ? null : view === "today" ? (
          <div className="space-y-4">
            <TodayPanel
              overview={overview}
              firstName={coachFirstName}
              pendingPlanReviews={stats?.pending_programs ?? 0}
              brainEnabled={creatorBrainEnabled}
              onClientPrimaryAction={runClientPrimaryAction}
              onOpenDrawer={(client) => setDrawerClient(client)}
              onAttentionAction={runAttentionAction}
              onNavigate={navigateDashboard}
            />
          </div>
        ) : view === "clients" || view === "checkins" || view === "plans" ? (
          <div>
            <ClientsSectionTabs
              view={view}
              clientsAtRisk={clientsAtRisk}
              missingDailyLogs={missingDailyLogs}
              plansNeedingReview={plansNeedingReview}
              onNavigate={navigateDashboard}
            />
            {view === "clients" ? (
          <div className="space-y-4">
            <ClientNurturePanel onSent={() => void load("refresh")} />
            <ClientOutreachPanel
              clients={rosterForPrograms}
              coachId={overview.coach?.id ? String(overview.coach.id) : null}
              onSent={() => void load("refresh")}
            />
            <ClientsPanel
              clients={filteredClients}
              totalClients={clientCount}
              hasMoreClients={overview.clients_pagination?.has_more ?? false}
              loadingMoreClients={loadingMoreClients}
              onLoadMoreClients={() => void loadMoreClients()}
              onOpenProfile={openClient}
              onOpenDrawer={(client) => setDrawerClient(client)}
              onPrimaryAction={runClientPrimaryAction}
              search={search}
              onSearchChange={setSearch}
              onAddClient={() => openAddClient("hub")}
              onGenerateAccessCode={() => openAddClient("code")}
              onExportClients={() => void handleExportClients()}
              exportingClients={exportingClients}
            />
          </div>
        ) : view === "checkins" ? (
          <CheckInsPanel
            clients={filteredClients}
            totalClients={checkinEligibleCount}
            hasMoreClients={overview.clients_pagination?.has_more ?? false}
            loadingMoreClients={loadingMoreClients}
            onLoadMoreClients={() => void loadMoreClients()}
            onOpenProfile={(client) => {
              void openClientProfile(client.id, "checkins");
            }}
            onClientDailyLogUpdated={(clientId, log) => {
              const patch = {
                daily_log_today: log,
                checked_in_today: true,
              };
              setOverview((prev) => {
                if (!prev) return prev;
                const wasLogged = prev.clients.some(
                  (c) => c.id === clientId && (c.daily_log_today || c.checked_in_today),
                );
                return {
                  ...prev,
                  clients: prev.clients.map((c) =>
                    c.id === clientId ? { ...c, ...patch } : c,
                  ),
                  stats: prev.stats
                    ? {
                        ...prev.stats,
                        checked_in_today: wasLogged
                          ? prev.stats.checked_in_today
                          : (prev.stats.checked_in_today ?? 0) + 1,
                        missing_checkins_today: wasLogged
                          ? prev.stats.missing_checkins_today
                          : Math.max(0, (prev.stats.missing_checkins_today ?? 0) - 1),
                      }
                    : prev.stats,
                };
              });
              setFullRosterClients((prev) =>
                prev
                  ? prev.map((c) => (c.id === clientId ? { ...c, ...patch } : c))
                  : prev,
              );
            }}
            search={search}
            onSearchChange={setSearch}
          />
            ) : (
          <PlansPanel
            clients={rosterForPrograms}
            initialClientId={programClientId}
            initialReviewClientId={programReviewClientId}
            initialEditorTab={programEditorTab}
            onInitialReviewHandled={clearProgramReviewClientId}
            onInitialClientHandled={clearProgramClientId}
            onInitialEditorTabHandled={() => setProgramEditorTab(null)}
            onPlanReviewResolved={markPlanReviewCleared}
            onNutritionPlanCreated={markNutritionPlanCreated}
            onOpenClientMessage={openClientMessage}
            onClientRemoved={(clientId) => {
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
                    active_clients: Math.max(
                      0,
                      (prev.stats?.active_clients ?? 1) - 1,
                    ),
                  },
                };
              });
              setFullRosterClients((prev) =>
                prev ? prev.filter((c) => c.id !== clientId) : prev,
              );
              // Functional update: this callback lives in the `!selected` branch
              // (Plans), so a closed-over `selected?.id` is typed as `never`.
              setSelected((prev) => (prev?.id === clientId ? null : prev));
              void load("refresh");
            }}
          />
            )}
          </div>
        ) : view === "inbox" ? (
          <InboxPanel
            coachId={String(overview.coach.id)}
            clients={rosterForPrograms}
            onAddClient={() => openAddClient("hub")}
            initialClientId={messageClientId ?? lastInboxClientId}
            initialRoomId={messageRoomId}
            initialMessageId={messageHighlightId}
            onInitialMessageHandled={() => setMessageHighlightId(null)}
            onInitialClientHandled={() => setMessageClientId(null)}
            onInitialRoomHandled={() => setMessageRoomId(null)}
            onClientUnreadCleared={markClientMessageRead}
            onCoachRepliedToClient={markCoachRepliedToClient}
            onClientReplyStateChanged={syncClientReplyState}
            onActiveDirectClientChange={(clientId) => {
              // Ignore null on remount (rooms not loaded yet) so we don't wipe
              // the client we're about to restore.
              if (clientId) setLastInboxClientId(clientId);
            }}
            onOpenClientProgram={openClientProgramEdit}
            onOpenClientProfile={(clientId) => {
              setLastInboxClientId(clientId);
              setMessageClientId(clientId);
              void openClientProfile(clientId, "overview");
            }}
            onOpenClientCheckIns={(clientId) => {
              setLastInboxClientId(clientId);
              setMessageClientId(clientId);
              void openClientProfile(clientId, "checkins");
            }}
          />
        ) : view === "calls" ? (
          <CallsPanel
            coachId={overview.coach.id}
            onNavigateToSchedule={() => setView("schedule")}
          />
        ) : view === "schedule" ? (
          <SchedulePanel
            clients={rosterForPrograms}
            initialClientId={scheduleClientId}
            onInitialClientHandled={() => setScheduleClientId(null)}
            onPendingCountChange={setScheduleAwaitingClient}
          />
        ) : view === "brain" ? (
          <BrainPanel enabled={creatorBrainEnabled} />
        ) : view === "growth" || view === "webinars" ? (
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
            <GrowthPanel
              key={view === "webinars" ? "growth-outreach" : "growth"}
              overview={overview}
              onOpenLead={(lead) => setSelectedLead(lead)}
              onRefresh={() => load("refresh")}
              initialTab={view === "webinars" ? "outreach" : "leads"}
              onTabChange={(tab) => {
                const nextView = tab === "outreach" ? "webinars" : "growth";
                if (view !== nextView) navigateDashboard(nextView);
              }}
            />
          </div>
        ) : view === "payouts" ? (
          <CoachPayoutsPanel />
        ) : view === "materials" ? (
          <MarketingMaterialsPanel
            brandName={
              (overview.coach.brand_name as string)?.trim() ||
              (overview.coach.name as string)?.trim() ||
              "FitFo"
            }
          />
        ) : view === "landing" ? (
          <LandingEditorPanel
            coach={overview.coach}
            creator={overview.creator}
            onBack={() => navigateDashboard("profile")}
            onSaved={() => void load("refresh")}
          />
        ) : (
          <ProfilePanel
            coach={overview.coach}
            creator={overview.creator}
            stats={overview.stats}
            onOpenLanding={() => navigateDashboard("landing")}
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
          coachHandle={(overview?.coach?.handle as string) || null}
          initialMethod={addClientMethod}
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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKeyDown);
    };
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
    <div className="relative z-50" ref={ref}>
      <button
        type="button"
        aria-label="Notifications"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
        className="relative flex h-9 w-9 items-center justify-center rounded-full border border-white/[0.1] bg-[#151517] text-[#a1a1aa] transition hover:border-white/[0.18] hover:bg-[#1d1d20] hover:text-[#f5f5f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/70"
      >
        <Bell size={17} />
        {localUnread > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#ff5a14] px-1 text-[10px] font-bold text-black">
            {localUnread > 9 ? "9+" : localUnread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          className="fixed left-3 right-3 top-[76px] z-50 overflow-hidden rounded-2xl border border-white/[0.1] bg-[#151517] shadow-[0_24px_64px_rgba(0,0,0,0.85)] sm:absolute sm:left-auto sm:right-0 sm:top-11 sm:w-[22rem]"
          role="dialog"
          aria-label="Notifications"
        >
          <div className="border-b border-white/[0.08] bg-[#151517] px-4 py-3">
            <p className="text-sm font-bold text-[#f5f5f4]">Notifications</p>
          </div>
          <div className="max-h-[calc(100dvh-140px)] overflow-y-auto bg-[#151517] sm:max-h-96">
            {items.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-[#9a9aa4]">
                Nothing yet. New clients and activity show up here.
              </p>
            ) : (
              items.map((n) => {
                const body = n.body?.replace(/\s+/g, " ").trim() || "";
                return (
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
                    className="flex w-full items-start gap-3 border-b border-white/[0.06] bg-[#151517] px-4 py-2.5 text-left transition last:border-0 hover:bg-[#1f1f22]"
                  >
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                        n.read_at ? "bg-transparent" : "bg-[#ff5a14]"
                      }`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold leading-snug text-[#f5f5f4]">
                        {n.title}
                      </span>
                      {body ? (
                        <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug text-[#a1a1aa]">
                          {body}
                        </span>
                      ) : null}
                      <span className="mt-0.5 block text-[11px] text-[#9a9aa4]">
                        {timeAgo(n.created_at)}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Presale / pipeline lead — not yet a full coaching client. */
function LeadProfileScreen({
  lead,
  onBack,
  onDeleted,
  onRefreshLead,
}: {
  lead: CohortLead;
  onBack: () => void;
  onDeleted?: (leadId: string) => void;
  onRefreshLead?: () => void | Promise<void>;
}) {
  const name = leadDisplayName(lead);
  const pipeline = (lead.pipeline_status || "").trim();
  const pipelineMeta = pipeline ? LAUNCH_PIPELINE_META[pipeline] : null;
  const kindLabel =
    lead.kind === "2on1_presale"
      ? "Launch presale"
      : lead.kind === "pipeline"
        ? "Pipeline lead"
        : lead.kind === "live_rsvp"
          ? "Webinar signup"
          : "Presale waitlist";
  const canDelete = lead.kind !== "2on1_presale" && lead.kind !== "pipeline";
  // Never surface the `no-phone:<email>` placeholder as a real number.
  const phone = realLeadPhone(lead);
  const email = lead.email?.trim();
  const sourceLabel = formatLeadSource(lead.source);
  const signedUp = formatWhen(lead.created_at);
  const lastActiveRaw = lead.last_inbound_at || lead.texted_in_at || null;
  const lastActive =
    lastActiveRaw && !sameInstant(lastActiveRaw, lead.created_at)
      ? formatWhen(lastActiveRaw)
      : null;
  const pipelineLabel = pipelineMeta?.label ?? (pipeline ? prettify(pipeline) : null);
  const launchEvents = [
    { label: "Opened launch", when: lead.launch_opened_at },
    { label: "iOS link clicked", when: lead.ios_clicked_at },
    { label: "Android link clicked", when: lead.android_clicked_at },
  ].filter((row) => Boolean(row.when));
  const quizRows = formatPresaleAudienceQuizRows(lead.audience_quiz);
  const canCharge =
    !lead.launch_paid_at &&
    (leadPaymentOnHold(lead) ||
      (lead.kind === "presale"
        ? Boolean(lead.launch_subscription_id && lead.card_saved_at)
        : leadHasCardOnFile(lead)));
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [payments, setPayments] = useState<LeadPaymentHistoryItem[] | null>(null);
  const [paymentsNote, setPaymentsNote] = useState<string | null>(null);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);
  const [paymentsLoading, setPaymentsLoading] = useState(true);
  const [paymentsTick, setPaymentsTick] = useState(0);
  const [charging, setCharging] = useState(false);
  const [chargeError, setChargeError] = useState<string | null>(null);
  const [chargeNote, setChargeNote] = useState<string | null>(null);
  const [cardLinks, setCardLinks] = useState<PresaleCardRepairLink[]>([]);

  useEffect(() => {
    let cancelled = false;
    setPaymentsLoading(true);
    setPaymentsError(null);
    setPaymentsNote(null);
    void fetchLeadPaymentHistory(lead.id)
      .then((res) => {
        if (cancelled) return;
        setPayments(res.items ?? []);
        setPaymentsNote(res.note ?? null);
      })
      .catch((e) => {
        if (cancelled) return;
        setPayments([]);
        setPaymentsError(
          e instanceof CoachingApiError
            ? e.message
            : e instanceof Error
              ? e.message
              : "Could not load payment history.",
        );
      })
      .finally(() => {
        if (!cancelled) setPaymentsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [lead.id, paymentsTick]);

  const handleCharge = async () => {
    if (!canCharge || charging) return;
    if (
      !window.confirm(
        `Charge ${name} now? If their card declines, you'll get a re-save link to text them.`,
      )
    ) {
      return;
    }
    setCharging(true);
    setChargeError(null);
    setChargeNote(null);
    setCardLinks([]);
    try {
      const result = await chargePresaleLaunch({
        dryRun: false,
        limit: 1,
        leadId: lead.id,
      });
      const charged = result.charged ?? 0;
      const declined = result.card_declined ?? 0;
      const links = (result.card_links ?? []).filter((l) => Boolean(l.url));
      setCardLinks(links);
      const parts = [
        charged > 0 ? "Charged" : null,
        declined > 0 ? "Card declined" : null,
        (result.failed ?? 0) > 0 ? "Charge failed" : null,
        links.length > 0 ? `${links.length} card re-save link` : null,
      ].filter(Boolean);
      setChargeNote(parts.length ? `${parts.join(" · ")}.` : result.note || "Done.");
      if (result.errors?.length && charged <= 0) {
        setChargeError(result.errors.slice(0, 2).join(" · "));
      }
      setPaymentsTick((n) => n + 1);
      await onRefreshLead?.();
    } catch (e) {
      setChargeError(
        e instanceof CoachingApiError
          ? e.message
          : e instanceof Error
            ? e.message
            : "Charge failed.",
      );
    } finally {
      setCharging(false);
    }
  };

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
        <div className="flex flex-wrap items-center gap-2">
          {canCharge ? (
            <button
              type="button"
              disabled={charging}
              onClick={() => void handleCharge()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-orange-500 px-3 py-1.5 text-xs font-bold text-black transition hover:bg-orange-400 disabled:opacity-50"
            >
              <CreditCard size={14} />
              {charging ? "Charging…" : "Charge now"}
            </button>
          ) : null}
          {canDelete ? (
            confirmDelete ? (
              <>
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
              </>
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
      </div>

      {deleteError ? (
        <p className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          {deleteError}
        </p>
      ) : null}
      {chargeError ? (
        <p className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          {chargeError}
        </p>
      ) : null}
      {chargeNote ? (
        <p className="mb-4 rounded-lg border border-border-soft bg-surface-muted/40 px-3 py-2 text-sm text-text-secondary">
          {chargeNote}
        </p>
      ) : null}
      {cardLinks.length > 0 ? (
        <div className="mb-4 rounded-xl border border-border-soft bg-surface p-4">
          <p className="mb-1 text-sm font-semibold text-text-primary">
            Re-save card link
          </p>
          <p className="mb-3 text-xs text-text-muted">
            Their card declined. Text this link - they enter a new card ($0) and get charged right away.
          </p>
          <ul className="flex flex-col gap-2">
            {cardLinks.map((link) => {
              const sms = canLaunchSms(link.phone)
                ? launchSmsHref(
                    link.phone,
                    name,
                    `hey, your card didn't go through for coaching. tap here to update it and lock your spot:\n\n${link.url}`,
                  )
                : null;
              return (
                <li
                  key={`${link.entitlement_id}-${link.url}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-muted/40 px-3 py-2"
                >
                  <span className="min-w-0 truncate text-xs text-text-secondary">
                    {link.url}
                  </span>
                  <div className="flex shrink-0 gap-1.5">
                    {sms ? (
                      <a
                        href={sms}
                        className="rounded-md bg-orange-500 px-2.5 py-1 text-xs font-bold text-black no-underline"
                      >
                        Text link
                      </a>
                    ) : null}
                    <button
                      type="button"
                      className="rounded-md border border-border-soft px-2.5 py-1 text-xs font-semibold text-text-secondary"
                      onClick={() => {
                        if (link.url) void navigator.clipboard.writeText(link.url);
                      }}
                    >
                      Copy
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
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
          {signedUp ? (
            <span>
              Signed up <span className="font-medium text-text-secondary">{signedUp}</span>
            </span>
          ) : null}
          {lastActive ? (
            <span>
              Last active <span className="font-medium text-text-secondary">{lastActive}</span>
            </span>
          ) : null}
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
            <LeadContactRow
              icon={Phone}
              label="Phone"
              value={formatLeadPhone(phone)}
              copyValue={phone}
              copyable
            />
            <LeadContactRow icon={Mail} label="Email" value={email} copyable />
            {sourceLabel ? (
              <LeadContactRow icon={Tag} label="Source" value={sourceLabel} />
            ) : null}
            <LeadContactRow icon={Clock} label="Signed up" value={signedUp} />
          </dl>
        </ProfileCard>

        <ProfileCard title="Status">
          <dl className="space-y-3 text-sm">
            {pipelineLabel ? <DetailRow label="Pipeline" value={pipelineLabel} /> : null}
            <LeadStatusRow label="Card on file" when={lead.card_saved_at} />
            <LeadStatusRow label="Paid" when={lead.launch_paid_at} />
            <LeadStatusRow label="Code redeemed" when={lead.code_redeemed_at} />
          </dl>
        </ProfileCard>

        {quizRows.length > 0 ? (
          <ProfileCard title="Quick quiz">
            <dl className="space-y-3 text-sm">
              {quizRows.map((row) => (
                <DetailRow key={row.label} label={row.label} value={row.value} />
              ))}
            </dl>
          </ProfileCard>
        ) : null}

        {lead.last_inbound_text ? (
          <ProfileCard title="Latest message">
            <div className="rounded-xl border border-border-soft/60 bg-surface-muted/30 p-4">
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-text-secondary">
                “{lead.last_inbound_text}”
              </p>
            </div>
            {lead.last_inbound_intent ? (
              <p className="mt-2 text-xs text-text-muted">
                Intent: {prettify(lead.last_inbound_intent)}
              </p>
            ) : null}
          </ProfileCard>
        ) : null}

        {launchEvents.length > 0 ? (
          <ProfileCard title="Launch activity">
            <dl className="space-y-3 text-sm">
              {launchEvents.map((row) => (
                <LeadStatusRow key={row.label} label={row.label} when={row.when} />
              ))}
            </dl>
          </ProfileCard>
        ) : null}

        <div className="lg:col-span-2">
          <LeadPaymentsCard
            loading={paymentsLoading}
            error={paymentsError}
            note={paymentsNote}
            items={payments ?? []}
          />
        </div>
      </div>

      <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-border-soft bg-surface-muted/30 px-4 py-3 text-sm text-text-muted">
        <Info size={16} className="mt-0.5 shrink-0 text-text-muted/80" />
        <p>
          {lead.kind === "live_rsvp"
            ? "This person reserved a spot for your live stream — they are not a coaching waitlist or card-down lead."
            : "This person is on your waitlist or presale list — they are not a full coaching client yet. Once they join and complete intake, their full profile will appear here."}
        </p>
      </div>
    </div>
  );
}

function leadKindBadgeClass(kind?: string): string {
  if (kind === "2on1_presale") return "border-violet-500/30 bg-violet-500/10 text-violet-200";
  if (kind === "pipeline") return "border-amber-500/30 bg-amber-500/10 text-amber-200";
  if (kind === "live_rsvp") return "border-orange-500/30 bg-orange-500/10 text-orange-200";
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
  copyValue,
  copyable = false,
}: {
  icon: LucideIcon;
  label: string;
  value: string | null | undefined;
  /** Raw value for clipboard when `value` is display-formatted (e.g. phone). */
  copyValue?: string | null;
  copyable?: boolean;
}) {
  const display = value?.trim();
  const clipboard = (copyValue || display || "").trim();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (!clipboard) return;
    try {
      await navigator.clipboard.writeText(clipboard);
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
        {copyable && clipboard ? (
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

function formatPaymentAmount(cents: number, currency: string): string {
  const code = (currency || "usd").toUpperCase();
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: code,
      maximumFractionDigits: 2,
    }).format(cents / 100);
  } catch {
    return `$${(cents / 100).toFixed(2)}`;
  }
}

function paymentStatusClass(status: string): string {
  const s = status.toLowerCase();
  if (s === "paid" || s === "succeeded") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";
  }
  if (s === "open" || s === "pending") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-200";
  }
  if (s === "failed" || s === "uncollectible" || s === "void") {
    return "border-red-500/30 bg-red-500/10 text-red-300";
  }
  return "border-border-soft bg-surface-muted text-text-secondary";
}

function LeadPaymentsCard({
  loading,
  error,
  note,
  items,
}: {
  loading: boolean;
  error: string | null;
  note: string | null;
  items: LeadPaymentHistoryItem[];
}) {
  return (
    <ProfileCard title="Stripe payments">
      {loading ? (
        <p className="text-sm text-text-muted">Loading charge history…</p>
      ) : error ? (
        <p className="text-sm text-red-300">{error}</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-text-muted">
          {note || "No Stripe charges on file for this lead."}
        </p>
      ) : (
        <ul className="divide-y divide-border-soft/60">
          {items.map((row) => {
            const link = row.hosted_invoice_url || row.receipt_url || null;
            const when = formatWhen(row.created_at);
            return (
              <li
                key={`${row.kind}-${row.id}`}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-text-primary">
                    {formatPaymentAmount(row.amount_cents, row.currency)}
                    <span className="ml-2 text-xs font-normal text-text-muted">
                      {row.kind === "invoice" ? "Invoice" : "Charge"}
                    </span>
                  </p>
                  <p className="mt-0.5 truncate text-xs text-text-muted">
                    {row.description?.trim() || when || row.id}
                    {row.description?.trim() && when ? ` · ${when}` : null}
                  </p>
                  {row.failure_message ? (
                    <p className="mt-1 text-xs text-red-300/90">{row.failure_message}</p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${paymentStatusClass(row.status)}`}
                  >
                    {row.status}
                  </span>
                  {link ? (
                    <a
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-semibold text-sky-300 hover:text-sky-200"
                    >
                      View
                    </a>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </ProfileCard>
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

function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}
