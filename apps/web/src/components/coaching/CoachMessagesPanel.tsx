"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  MessageSquarePlus,
  CalendarPlus,
  Hash,
  Megaphone,
  Loader2,
  UserRound,
  HelpCircle,
  RefreshCw,
  SendHorizontal,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  Bell,
  Mic,
  Paperclip,
  Video,
  X,
  Search,
  ArrowLeft,
} from "lucide-react";
import {
  ChatElement,
  ChatSession,
  Elements,
} from "@whop/embedded-components-react-js";
import { loadWhopElements } from "@whop/embedded-components-vanilla-js";

import {
  CoachingApiError,
  archiveChatRoom,
  createChatRoom,
  deleteRoomMessage,
  editClientDirectMessage,
  editRoomMessage,
  fetchChatToken,
  fetchCoachVoice,
  getClientDirectMessages,
  getRoomMessages,
  listChatRooms,
  sendClientDirectMessage,
  sendClientsVoiceMessage,
  sendRoomMessage,
  sendRoomMessageWithMedia,
  sendRoomVoiceMessage,
  setMemberMute,
  suggestClientNudges,
  suggestClientReply,
  type CoachChatConfig,
  type CoachDirectThread,
  type CoachChatRoom,
  type CoachMemberMute,
  type CoachMuteDuration,
  type CoachNudgeOption,
  type CoachRoomChatMessage,
  type CoachVoiceStatus,
  type CohortClient,
} from "@/lib/coachingApi";
import { formatVoiceError } from "./CoachVoiceSetupCard";
import {
  buildLocalNudgeOptions,
  getInactiveClients,
} from "@/lib/coachClientActivity";
import { ClientRosterPicker } from "./ClientRosterPicker";
import { CoachPrivateCallOverlay } from "@/components/calls/CoachPrivateCallOverlay";
import { ScheduleCallModal } from "./dashboard/ScheduleCallModal";
import { preloadPrivateCallAgora } from "@/lib/agoraPrivateCall";
import { DirectMessageClientContext } from "./DirectMessageClientContext";
import { FitfoChatEmptyState } from "./FitfoChatEmptyState";
import {
  clientDisplayName,
  clientInitials,
  relativeAgo,
} from "./dashboard/clientCells";
import {
  inboxStatusForClient,
  waitingOnYou,
  type DirectReplyState,
} from "./dashboard/inboxStatus";
import { DASHBOARD } from "./dashboard/dashboardTheme";
import {
  ChatMessageAttachments,
  ChatReplyComposeBar,
  CoachingChatMessageRow,
  chatMessageGroupStart,
} from "./CoachingChatMessage";
import { hideWhopChatEmptyState, whopChatHasMessages } from "@/lib/whopChatDom";
import {
  chatMessageListPreview,
  formatMessageDayDivider,
  messageDayKey,
} from "@/lib/coachingChatFormat";
import { useCoachingChatReminders } from "@/lib/coachingChatReminders";
import { prepareChatContent } from "@/lib/chatContent";

type WhopElementsHandle = ReturnType<typeof loadWhopElements>;

const NATIVE_CHAT_CONFIG: CoachChatConfig = {
  enabled: true,
  can_create_rooms: true,
};
const coachRoomListCache = new Map<string, CoachChatRoom[]>();
const directThreadCache = new Map<string, CoachDirectThread>();
let coachChatCacheGeneration = 0;
const sharedThreadCache = new Map<
  string,
  {
    current_user_id: string;
    messages: CoachRoomChatMessage[];
    member_mutes: CoachMemberMute[];
    allow_uploads: boolean;
  }
>();

export function clearCoachMessageCaches() {
  coachChatCacheGeneration += 1;
  coachRoomListCache.clear();
  directThreadCache.clear();
  sharedThreadCache.clear();
}

function cacheRecent<K, V>(cache: Map<K, V>, key: K, value: V, maxEntries: number) {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > maxEntries) {
    const oldest = cache.keys().next().value as K | undefined;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** Stable token getter — the SDK calls this and refreshes the token itself. */
async function getChatToken(): Promise<string> {
  const { token } = await fetchChatToken();
  return token;
}

const STANDARD_SHARED_TYPES = new Set<CoachChatRoom["room_type"]>([
  "announcement",
  "general",
  "ask",
  "community",
]);

const ROOM_TYPE_ORDER: Record<CoachChatRoom["room_type"], number> = {
  announcement: 0,
  general: 1,
  ask: 2,
  community: 3,
  private: 4,
  group: 5,
};

function sortRooms(rooms: CoachChatRoom[]): CoachChatRoom[] {
  return [...rooms].sort((a, b) => {
    const orderDiff = (ROOM_TYPE_ORDER[a.room_type] ?? 99) - (ROOM_TYPE_ORDER[b.room_type] ?? 99);
    if (orderDiff !== 0) return orderDiff;
    return a.name.localeCompare(b.name);
  });
}

function dedupePrivateRooms(rooms: CoachChatRoom[]): CoachChatRoom[] {
  const shared = rooms.filter((room) => room.room_type !== "private");
  const byClient = new Map<string, CoachChatRoom>();
  for (const room of rooms) {
    if (room.room_type !== "private") continue;
    const key = room.client_id ?? room.id;
    const prev = byClient.get(key);
    if (!prev || room.updated_at >= prev.updated_at) {
      byClient.set(key, room);
    }
  }
  return sortRooms([...shared, ...byClient.values()]);
}

function directMessageRecency(
  client: CohortClient,
  roomUpdatedAtByClientId?: ReadonlyMap<string, string>,
): number {
  return Math.max(
    0,
    ...[
      roomUpdatedAtByClientId?.get(client.id),
      client.last_direct_message_at,
      client.pending_message_at,
    ].map((raw) => {
      if (!raw) return 0;
      const timestamp = new Date(raw).getTime();
      return Number.isFinite(timestamp) ? timestamp : 0;
    }),
  );
}

function sortDirectClients(
  clients: CohortClient[],
  roomUpdatedAtByClientId?: ReadonlyMap<string, string>,
): CohortClient[] {
  const seen = new Set<string>();
  const unique = clients.filter((client) => {
    const key = client.profile_id?.trim() || client.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return [...unique].sort((a, b) => {
    const replyDiff =
      (waitingOnYou(b) ? 1 : 0) -
      (waitingOnYou(a) ? 1 : 0);
    if (replyDiff !== 0) return replyDiff;
    const unreadDiff =
      ((b.unread_message_count ?? 0) > 0 ? 1 : 0) -
      ((a.unread_message_count ?? 0) > 0 ? 1 : 0);
    if (unreadDiff !== 0) return unreadDiff;
    const tb = directMessageRecency(b, roomUpdatedAtByClientId);
    const ta = directMessageRecency(a, roomUpdatedAtByClientId);
    if (tb !== ta) return tb - ta;
    if (tb > 0) return 0;
    return clientDisplayName(a).localeCompare(clientDisplayName(b));
  });
}

function roomIcon(roomType: CoachChatRoom["room_type"]) {
  if (roomType === "announcement") return Megaphone;
  if (roomType === "ask") return HelpCircle;
  if (roomType === "private") return UserRound;
  return Hash;
}

function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => {
    if (
      element.hasAttribute("hidden") ||
      element.getAttribute("aria-hidden") === "true"
    ) {
      return false;
    }
    const closedDetails = element.closest("details:not([open])");
    return !closedDetails || closedDetails.querySelector("summary") === element;
  });
}

export function CoachMessagesPanel({
  coachId,
  clients,
  onAddClient,
  initialClientId,
  initialRoomId,
  initialMessageId,
  onInitialMessageHandled,
  onInitialClientHandled,
  onInitialRoomHandled,
  onClientUnreadCleared,
  onCoachRepliedToClient,
  onClientReplyStateChanged,
  onOpenClientProgram,
  onOpenClientProfile,
  onOpenClientCheckIns,
  onActiveDirectClientChange,
  containerClassName = "flex h-[calc(100vh-9rem)] gap-1.5",
}: {
  coachId: string;
  clients: CohortClient[];
  onAddClient?: () => void;
  initialClientId?: string | null;
  /** Open an existing chat room by id (Outreach Open DM). */
  initialRoomId?: string | null;
  /** When set, open the thread and scroll/flash this message (e.g. from a program-editor reminder). */
  initialMessageId?: string | null;
  onInitialMessageHandled?: () => void;
  onInitialClientHandled?: () => void;
  onInitialRoomHandled?: () => void;
  onClientUnreadCleared?: (clientId: string) => void;
  /** Coach sent a direct reply — thread no longer waits on them. */
  onCoachRepliedToClient?: (clientId: string) => void;
  /** Keep the roster queue in sync with the latest message found by thread polling. */
  onClientReplyStateChanged?: (clientId: string, state: DirectReplyState) => void;
  onOpenClientProgram?: (clientId: string) => void;
  onOpenClientProfile?: (clientId: string) => void;
  onOpenClientCheckIns?: (clientId: string) => void;
  /** Fired when the open private DM client changes (or clears). */
  onActiveDirectClientChange?: (clientId: string | null) => void;
  /** Override the root layout classes — lets host shells size this to their own chrome. */
  containerClassName?: string;
}) {
  const [elements, setElements] = useState<WhopElementsHandle | null>(null);
  const config = NATIVE_CHAT_CONFIG;
  const cachedRooms = coachRoomListCache.get(coachId);
  const [rooms, setRooms] = useState<CoachChatRoom[]>(() => cachedRooms ?? []);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(
    () => cachedRooms?.find((room) => room.room_type !== "private")?.id ?? null,
  );
  const [loading, setLoading] = useState(() => !cachedRooms);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showEmptyOverlay, setShowEmptyOverlay] = useState(true);
  const [openingDirectClientId, setOpeningDirectClientId] = useState<string | null>(null);
  const [localDmActivity, setLocalDmActivity] = useState<Map<string, string>>(() => new Map());
  const [dmFilter, setDmFilter] = useState<"reply" | "reminders" | "all">("all");
  const [dmSearch, setDmSearch] = useState("");
  const dmFilterInitialized = useRef(false);
  const { hasReminder, toggleReminder } = useCoachingChatReminders();
  const initialized = useRef(false);
  const openingClientRef = useRef<string | null>(null);
  const handledInitialClientRef = useRef<string | null>(null);
  const openingRoomRef = useRef<string | null>(null);
  const chatHostRef = useRef<HTMLDivElement | null>(null);

  // Whop elements must initialize on the client only (touches window).
  useEffect(() => {
    setElements(loadWhopElements());
  }, []);

  const load = useCallback(async () => {
    const hasCachedRooms = coachRoomListCache.has(coachId);
    const cacheGeneration = coachChatCacheGeneration;
    if (!hasCachedRooms) setLoading(true);
    setError(null);
    try {
      const { rooms: list } = await listChatRooms();
      if (cacheGeneration !== coachChatCacheGeneration) return;
      const normalized = dedupePrivateRooms(list);
      cacheRecent(coachRoomListCache, coachId, normalized, 4);
      setRooms(normalized);
      setActiveRoomId((prev) => {
        if (prev && normalized.some((room) => room.id === prev)) return prev;
        return normalized.find((room) => room.room_type !== "private")?.id ?? null;
      });
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Could not load chat.");
    } finally {
      setLoading(false);
    }
  }, [coachId]);

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    void load();
  }, [load]);

  useEffect(() => {
    if (!loading) cacheRecent(coachRoomListCache, coachId, rooms, 4);
  }, [coachId, loading, rooms]);

  useEffect(() => {
    if (!initialRoomId || loading || !config?.enabled) return;
    if (openingRoomRef.current === initialRoomId) return;

    const existing = rooms.find((room) => room.id === initialRoomId);
    if (existing) {
      openingRoomRef.current = initialRoomId;
      if (existing.client_id) onClientUnreadCleared?.(existing.client_id);
      setActiveRoomId(existing.id);
      setDmFilter("all");
      onInitialRoomHandled?.();
      openingRoomRef.current = null;
      return;
    }

    // Room may not be in the cached list yet — refetch once, then select.
    openingRoomRef.current = initialRoomId;
    setDmFilter("all");
    let cancelled = false;
    void listChatRooms()
      .then(({ rooms: list }) => {
        if (cancelled) return;
        const normalized = dedupePrivateRooms(list);
        setRooms(normalized);
        const match = normalized.find((room) => room.id === initialRoomId);
        if (match) {
          if (match.client_id) onClientUnreadCleared?.(match.client_id);
          setActiveRoomId(match.id);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) {
          openingRoomRef.current = null;
          onInitialRoomHandled?.();
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    config?.enabled,
    initialRoomId,
    loading,
    onClientUnreadCleared,
    onInitialRoomHandled,
    rooms,
  ]);

  useEffect(() => {
    if (!initialClientId) {
      handledInitialClientRef.current = null;
      return;
    }
    if (loading || !config?.enabled) return;
    if (initialRoomId) return;
    if (handledInitialClientRef.current === initialClientId) return;
    if (openingClientRef.current === initialClientId) return;

    const existing = rooms.find(
      (room) => room.room_type === "private" && room.client_id === initialClientId,
    );
    if (existing) {
      handledInitialClientRef.current = initialClientId;
      onClientUnreadCleared?.(initialClientId);
      setActiveRoomId(existing.id);
      setDmFilter("all");
      onInitialClientHandled?.();
      return;
    }

    openingClientRef.current = initialClientId;
    handledInitialClientRef.current = initialClientId;
    onClientUnreadCleared?.(initialClientId);
    const client = clients.find((item) => item.id === initialClientId);
    const clientName = client?.preferred_name || client?.name || "Client";
    void createChatRoom({
      name: `Chat with ${clientName}`,
      room_type: "private",
      client_id: initialClientId,
    })
      .then(({ room }) => {
        setRooms((prev) => dedupePrivateRooms([room, ...prev]));
        setActiveRoomId(room.id);
        setDmFilter("all");
      })
      .catch(() => undefined)
      .finally(() => {
        openingClientRef.current = null;
        onInitialClientHandled?.();
      });
  }, [
    clients,
    config?.enabled,
    initialClientId,
    initialRoomId,
    loading,
    onInitialClientHandled,
    onClientUnreadCleared,
    rooms,
  ]);

  const sharedRooms = useMemo(
    () => rooms.filter((room) => room.room_type !== "private"),
    [rooms],
  );
  const bumpDirectMessageActivity = useCallback((clientId: string) => {
    const now = new Date().toISOString();
    setLocalDmActivity((prev) => {
      const next = new Map(prev);
      next.set(clientId, now);
      return next;
    });
    setRooms((prev) =>
      prev.map((room) =>
        room.room_type === "private" && room.client_id === clientId
          ? { ...room, updated_at: now }
          : room,
      ),
    );
    onCoachRepliedToClient?.(clientId);
  }, [onCoachRepliedToClient]);

  const roomUpdatedAtByClientId = useMemo(() => {
    const map = new Map<string, string>();
    for (const room of rooms) {
      if (room.room_type !== "private" || !room.client_id) continue;
      const prev = map.get(room.client_id);
      const ts = room.updated_at || room.created_at;
      if (!prev || ts > prev) map.set(room.client_id, ts);
    }
    for (const [clientId, ts] of localDmActivity) {
      const prev = map.get(clientId);
      if (!prev || ts > prev) map.set(clientId, ts);
    }
    return map;
  }, [localDmActivity, rooms]);
  const directClients = useMemo(
    () => sortDirectClients(clients, roomUpdatedAtByClientId),
    [clients, roomUpdatedAtByClientId],
  );

  const waitingCount = useMemo(
    () => directClients.filter(waitingOnYou).length,
    [directClients],
  );
  const reminderCount = useMemo(
    () => directClients.filter((client) => hasReminder(client.id)).length,
    [directClients, hasReminder],
  );

  // Default All; once clients are loaded, focus the real reply queue when needed.
  useEffect(() => {
    if (dmFilterInitialized.current || loading) return;
    dmFilterInitialized.current = true;
    if (waitingCount > 0 && !initialClientId && !initialRoomId) {
      setDmFilter("reply");
      setActiveRoomId(null);
    }
  }, [initialClientId, initialRoomId, loading, waitingCount]);

  const dmSearchQuery = dmSearch.trim().toLowerCase();

  const visibleDirectClients = useMemo(() => {
    // Searching looks across the full roster so the active queue never hides matches.
    const pool = dmSearchQuery || dmFilter === "all"
      ? directClients
      : dmFilter === "reminders"
        ? directClients.filter((client) => hasReminder(client.id))
        : directClients.filter(waitingOnYou);
    if (!dmSearchQuery) return pool;
    return pool.filter((client) => {
      const name = clientDisplayName(client).toLowerCase();
      const email = (client.email || "").toLowerCase();
      const phone = (client.phone || "").toLowerCase();
      return (
        name.includes(dmSearchQuery) ||
        email.includes(dmSearchQuery) ||
        phone.includes(dmSearchQuery)
      );
    });
  }, [directClients, dmFilter, dmSearchQuery, hasReminder]);

  const visibleSharedRooms = useMemo(() => {
    if (!dmSearchQuery) return sharedRooms;
    return sharedRooms.filter((room) => room.name.toLowerCase().includes(dmSearchQuery));
  }, [dmSearchQuery, sharedRooms]);

  const clearClientUnread = useCallback(
    (clientId: string) => {
      onClientUnreadCleared?.(clientId);
    },
    [onClientUnreadCleared],
  );

  const openDirectClient = useCallback(
    async (clientId: string) => {
      clearClientUnread(clientId);
      const existing = rooms.find(
        (room) => room.room_type === "private" && room.client_id === clientId,
      );
      if (existing) {
        setActiveRoomId(existing.id);
        return;
      }
      if (openingDirectClientId === clientId) return;
      setOpeningDirectClientId(clientId);
      const client = clients.find((item) => item.id === clientId);
      const clientName = client ? clientDisplayName(client) : "Client";
      try {
        const { room } = await createChatRoom({
          name: clientName,
          room_type: "private",
          client_id: clientId,
        });
        setRooms((prev) => dedupePrivateRooms([room, ...prev]));
        setActiveRoomId(room.id);
      } catch (e) {
        setError(e instanceof CoachingApiError ? e.message : "Could not open this chat.");
      } finally {
        setOpeningDirectClientId(null);
      }
    },
    [clearClientUnread, clients, openingDirectClientId, rooms],
  );

  const activeRoom = rooms.find((r) => r.id === activeRoomId) ?? null;
  const activeDirectClientId =
    activeRoom?.room_type === "private" ? activeRoom.client_id : null;
  const selectDmFilter = (
    next: "reply" | "reminders" | "all",
  ) => {
    setDmFilter(next);
    if (next === "all" || !activeRoom) return;
    const activeClient = activeDirectClientId
      ? clients.find((client) => client.id === activeDirectClientId)
      : null;
    const staysVisible =
      activeClient != null &&
      (next === "reply"
        ? waitingOnYou(activeClient)
        : hasReminder(activeClient.id));
    if (!staysVisible) setActiveRoomId(null);
  };

  useEffect(() => {
    onActiveDirectClientChange?.(activeDirectClientId ?? null);
  }, [activeDirectClientId, onActiveDirectClientChange]);

  const activeDirectClientName = useMemo(() => {
    if (!activeDirectClientId) return null;
    const client = clients.find((item) => item.id === activeDirectClientId);
    return client ? clientDisplayName(client) : activeRoom?.name ?? "Client";
  }, [activeDirectClientId, activeRoom?.name, clients]);
  const activeRoomIsSharedNative = Boolean(
    activeRoom && activeRoom.room_type !== "private",
  );

  // Whop ships its own empty-state typography; hide it so our Satoshi overlay shows.
  useEffect(() => {
    const host = chatHostRef.current;
    if (!host || !activeRoom?.whop_channel_id) return;

    const scrub = () => {
      hideWhopChatEmptyState(host);
      setShowEmptyOverlay(!whopChatHasMessages(host));
    };
    scrub();
    const obs = new MutationObserver(scrub);
    obs.observe(host, { childList: true, subtree: true });
    const timer = window.setInterval(scrub, 1200);
    return () => {
      obs.disconnect();
      window.clearInterval(timer);
    };
  }, [activeRoom?.whop_channel_id]);

  useEffect(() => {
    setShowEmptyOverlay(true);
  }, [activeRoom?.whop_channel_id]);

  const handleCreate = useCallback(
    async (name: string, roomType: CoachChatRoom["room_type"], clientIds: string[]) => {
      setCreating(true);
      setError(null);
      try {
        const { room } = await createChatRoom({
          name,
          room_type: roomType,
          client_id: clientIds[0] ?? undefined,
        });
        setRooms((prev) => dedupePrivateRooms([room, ...prev]));
        setActiveRoomId(room.id);
        setShowCreate(false);
      } catch (e) {
        setError(e instanceof CoachingApiError ? e.message : "Could not create chat.");
      } finally {
        setCreating(false);
      }
    },
    [],
  );

  const handleArchive = useCallback(
    async (roomId: string) => {
      try {
        await archiveChatRoom(roomId);
        setRooms((prev) => prev.filter((r) => r.id !== roomId));
        setActiveRoomId((prev) => (prev === roomId ? null : prev));
      } catch {
        /* non-fatal */
      }
    },
    [],
  );

  if (loading) {
    return (
      <div className="flex h-[60vh] items-center justify-center text-text-muted">
        <Loader2 className="mr-2 animate-spin" size={18} /> Loading chat…
      </div>
    );
  }

  if (config && !config.enabled) {
    return (
      <div className="rounded-xl border border-border-soft bg-surface p-8 text-center">
        <MessageSquarePlus className="mx-auto text-text-muted" size={28} />
        <h3 className="mt-3 text-[16px] font-semibold text-text-primary">Chat isn&apos;t set up yet</h3>
        <p className="mx-auto mt-2 max-w-md text-[14px] leading-relaxed text-text-secondary">
          Messaging is powered by Whop. Add your <code className="rounded bg-surface-muted px-1">WHOP_API_KEY</code>{" "}
          and <code className="rounded bg-surface-muted px-1">WHOP_COMPANY_ID</code> on the server to turn it on.
        </p>
      </div>
    );
  }

  return (
    <div className={containerClassName}>
      {/* Conversation list — direct reply/reminder queues plus the full roster. */}
      <aside
        className={`scrollarea w-full shrink-0 flex-col overflow-y-auto border-r border-white/[0.12] lg:w-[320px] ${
          activeRoom ? "hidden lg:flex" : "flex"
        }`}
        style={{ background: DASHBOARD.sidebarBg }}
      >
        <div
          className="sticky top-0 z-[1] border-b border-white/[0.1] px-4 py-3.5"
          style={{ background: DASHBOARD.sidebarBg }}
        >
          <div className="flex gap-1.5" role="group" aria-label="Inbox filters">
            <button
              type="button"
              onClick={() => selectDmFilter("reply")}
              aria-pressed={dmFilter === "reply"}
              className="inline-flex h-[26px] min-w-0 flex-1 items-center justify-center gap-1 rounded-[7px] px-2 text-[12px] font-bold"
              style={{
                background: dmFilter === "reply" ? DASHBOARD.elevated : "transparent",
                color: dmFilter === "reply" ? DASHBOARD.text : DASHBOARD.textMuted,
              }}
            >
              <span className="truncate">Needs reply</span>
              {waitingCount > 0 ? <span className="shrink-0">{waitingCount}</span> : null}
            </button>
            <button
              type="button"
              onClick={() => selectDmFilter("reminders")}
              aria-pressed={dmFilter === "reminders"}
              className="inline-flex h-[26px] min-w-0 flex-1 items-center justify-center gap-1 rounded-[7px] px-2 text-[12px] font-semibold"
              style={{
                background: dmFilter === "reminders" ? DASHBOARD.elevated : "transparent",
                color: dmFilter === "reminders" ? DASHBOARD.text : DASHBOARD.textMuted,
              }}
            >
              <span className="truncate">Reminders</span>
              {reminderCount > 0 ? <span className="shrink-0">{reminderCount}</span> : null}
            </button>
            <button
              type="button"
              onClick={() => selectDmFilter("all")}
              aria-pressed={dmFilter === "all"}
              className="inline-flex h-[26px] items-center rounded-[7px] px-2.5 text-[12px] font-semibold"
              style={{
                background: dmFilter === "all" ? DASHBOARD.elevated : "transparent",
                color: dmFilter === "all" ? DASHBOARD.text : DASHBOARD.textMuted,
              }}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              disabled={!config?.can_create_rooms}
              aria-label="Start a new chat"
              title={
                config?.can_create_rooms
                  ? "Message a client"
                  : "Set WHOP_CHAT_APP_ID to create chats"
              }
              className="ml-auto rounded-lg p-1 transition disabled:opacity-40"
              style={{ color: DASHBOARD.textMuted }}
            >
              <MessageSquarePlus size={18} />
            </button>
          </div>
          <label className="relative mt-3 block">
            <span className="sr-only">Search clients</span>
            <Search
              size={14}
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
              style={{ color: DASHBOARD.textFaint }}
            />
            <input
              type="search"
              value={dmSearch}
              onChange={(e) => {
                const next = e.target.value;
                setDmSearch(next);
                if (next.trim()) setDmFilter("all");
              }}
              aria-label="Search clients"
              placeholder="Search clients…"
              className="h-9 w-full rounded-lg border border-white/[0.12] bg-[#151517] py-2 pl-8 pr-8 text-[13px] outline-none placeholder:text-[#8a8a94] focus:border-white/25"
              style={{ color: DASHBOARD.text }}
            />
            {dmSearch.trim() ? (
              <button
                type="button"
                onClick={() => setDmSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 transition hover:bg-white/10"
                style={{ color: DASHBOARD.textMuted }}
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            ) : null}
          </label>
        </div>

        <div className="flex-1">
          {visibleDirectClients.length === 0 &&
          (dmFilter !== "all" || visibleSharedRooms.length === 0) ? (
            <p className="px-4 py-8 text-center text-[13px]" style={{ color: DASHBOARD.textMuted }}>
              {dmSearchQuery
                ? "No clients match that search."
                : dmFilter === "reply" && directClients.length > 0
                  ? "You're caught up — no replies needed."
                  : dmFilter === "reminders" && directClients.length > 0
                    ? "No reminders set."
                  : "Setting up your coaching chats…"}
            </p>
          ) : (
            <>
              {(dmFilter === "all" || dmSearchQuery) && visibleSharedRooms.length > 0 ? (
                <div className="border-b border-white/[0.08] py-2">
                  <p
                    className="px-4 pb-1.5 text-[11px] font-bold uppercase tracking-[0.08em]"
                    style={{ color: DASHBOARD.textFaint }}
                  >
                    Community
                  </p>
                  {visibleSharedRooms.map((room) => {
                    const active = room.id === activeRoomId;
                    const Icon = roomIcon(room.room_type);
                    const isStandard = STANDARD_SHARED_TYPES.has(room.room_type);
                    return (
                      <div
                        key={room.id}
                        className="group flex w-full items-center border-l-2 transition"
                        style={{
                          background: active ? DASHBOARD.card : "transparent",
                          borderLeftColor: active ? DASHBOARD.accent : "transparent",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveRoomId(room.id)}
                          aria-current={active ? "page" : undefined}
                          className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3.5 text-left"
                        >
                          <Icon
                            size={15}
                            style={{ color: active ? DASHBOARD.accent : DASHBOARD.textMuted }}
                          />
                          <span
                            className="flex-1 truncate text-[13.5px] font-semibold"
                            style={{ color: DASHBOARD.text }}
                          >
                            {room.name}
                          </span>
                        </button>
                        {!isStandard ? (
                          <button
                            type="button"
                            onClick={() => void handleArchive(room.id)}
                            className="mr-3 rounded-md px-2 py-1 text-[11px] opacity-100 transition hover:bg-white/[0.06] focus:opacity-100 lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100"
                            style={{ color: DASHBOARD.textMuted }}
                          >
                            Archive
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {visibleDirectClients.map((client) => {
                const room = rooms.find(
                  (item) => item.room_type === "private" && item.client_id === client.id,
                );
                const active =
                  activeDirectClientId === client.id ||
                  Boolean(room && room.id === activeRoomId);
                const opening = openingDirectClientId === client.id;
                const name = clientDisplayName(client);
                const status = inboxStatusForClient(client);
                const unreadCount = client.unread_message_count ?? 0;
                const unread = unreadCount > 0;
                const reminderOn = hasReminder(client.id);
                const preview =
                  client.awaiting_coach_reply_preview?.trim() ||
                  client.pending_message_preview?.trim() ||
                  (reminderOn ? "Reminder set" : "No recent messages");
                const timeRaw = relativeAgo(
                  client.awaiting_coach_reply_at ||
                    client.pending_message_at ||
                    client.last_direct_message_at ||
                    room?.updated_at ||
                    null,
                );
                const time =
                  !timeRaw || timeRaw === "—"
                    ? ""
                    : timeRaw.replace(/ ago$/, "").replace(/^just now$/, "now");
                return (
                  <button
                    key={client.id}
                    type="button"
                    disabled={opening}
                    onClick={() => void openDirectClient(client.id)}
                    aria-current={active ? "page" : undefined}
                    className="flex w-full gap-3 border-b border-white/[0.08] border-l-2 px-4 py-3.5 text-left transition disabled:opacity-60"
                    style={{
                      background: active ? DASHBOARD.card : "transparent",
                      borderLeftColor: active ? DASHBOARD.accent : "transparent",
                    }}
                  >
                    <span
                      className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[13px] font-bold text-white"
                      style={{ background: "#2a2a30" }}
                    >
                      {clientInitials(client)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            className="truncate text-[13.5px] font-bold"
                            style={{ color: DASHBOARD.text }}
                          >
                            {name}
                          </span>
                          {unread ? (
                            <span
                              className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums"
                              style={{
                                background: DASHBOARD.accent,
                                color: "#000",
                              }}
                              aria-label={`${unreadCount} unread`}
                            >
                              {unreadCount}
                            </span>
                          ) : null}
                          {reminderOn ? (
                            <Bell
                              size={12}
                              className="shrink-0 fill-current"
                              style={{ color: DASHBOARD.yellow }}
                              aria-label="Reminder set"
                            />
                          ) : null}
                        </span>
                        <span
                          className="shrink-0 text-[11px]"
                          style={{ color: DASHBOARD.textFaint }}
                        >
                          {time}
                        </span>
                      </div>
                      <p
                        className="mb-1.5 mt-0.5 truncate text-[12.5px]"
                        style={{
                          color: unread ? "#d4d4d8" : DASHBOARD.textMuted,
                        }}
                      >
                        {preview}
                      </p>
                      {status ? (
                        <span
                          className="inline-flex h-[19px] items-center rounded-md px-2 text-[10.5px] font-bold tracking-wide"
                          style={{ color: status.color, background: status.bg }}
                        >
                          {status.label}
                        </span>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </>
          )}
        </div>
      </aside>

      {/* Chat surface */}
      <div
        className="flex min-w-0 flex-1 flex-col overflow-hidden"
        style={{ background: DASHBOARD.pageBg }}
      >
        {error ? (
          <div className="border-b border-red-500/30 bg-red-500/10 px-4 py-2.5 text-[13px] text-red-300">
            {error}
          </div>
        ) : null}

        {activeRoom?.room_type === "private" && activeDirectClientId && activeDirectClientName ? (
          <DirectClientChat
            key={activeDirectClientId}
            coachId={coachId}
            clientId={activeDirectClientId}
            clientName={activeDirectClientName}
            cohortClient={clients.find((item) => item.id === activeDirectClientId) ?? null}
            onOpenProgram={
              onOpenClientProgram
                ? () => onOpenClientProgram(activeDirectClientId)
                : undefined
            }
            onOpenProfile={
              onOpenClientProfile
                ? () => onOpenClientProfile(activeDirectClientId)
                : undefined
            }
            onOpenCheckIns={
              onOpenClientCheckIns
                ? () => onOpenClientCheckIns(activeDirectClientId)
                : undefined
            }
            onThreadOpened={clearClientUnread}
            onReplyStateChanged={onClientReplyStateChanged}
            onMessageActivity={bumpDirectMessageActivity}
            highlightMessageId={initialMessageId ?? null}
            onHighlightHandled={onInitialMessageHandled}
            hasReminder={hasReminder(activeDirectClientId)}
            onToggleReminder={() => toggleReminder(activeDirectClientId)}
            onBack={() => setActiveRoomId(null)}
          />
        ) : activeRoom && activeRoomIsSharedNative ? (
          <NativeRoomChat
            key={activeRoom.id}
            coachId={coachId}
            room={activeRoom}
            onBack={() => setActiveRoomId(null)}
          />
        ) : activeRoom?.whop_channel_id && elements ? (
          <div className="relative min-h-0 flex-1">
            <button
              type="button"
              onClick={() => setActiveRoomId(null)}
              className="absolute left-3 top-3 z-10 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-[#151517] text-text-secondary shadow-lg lg:hidden"
              aria-label="Back to inbox"
            >
              <ArrowLeft size={18} />
            </button>
            {showEmptyOverlay ? <FitfoChatEmptyState room={activeRoom} /> : null}
            <div ref={chatHostRef} className="fitfo-whop-chat-host relative z-[2] h-full min-h-0">
              <Elements
                elements={elements}
                appearance={{ theme: { appearance: "dark", accentColor: "orange", grayColor: "auto" } }}
              >
                <ChatSession token={getChatToken}>
                  <ChatElement
                    key={activeRoom.whop_channel_id}
                    options={{ channelId: activeRoom.whop_channel_id }}
                    style={{ height: "100%", width: "100%" }}
                  />
                </ChatSession>
              </Elements>
            </div>
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <MessageSquarePlus size={28} style={{ color: DASHBOARD.textMuted }} />
            <p className="mt-3 text-[15px] font-medium" style={{ color: DASHBOARD.text }}>
              {rooms.length === 0 ? "Create your first chat" : "Select a chat"}
            </p>
            <p className="mt-1 max-w-sm text-[13px]" style={{ color: DASHBOARD.textSecondary }}>
              Pick a client from the inbox to open a private thread.
            </p>
            {rooms.length === 0 && config?.can_create_rooms ? (
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="mt-5 inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-[14px] font-bold text-black transition hover:opacity-90"
                style={{ background: DASHBOARD.accent }}
              >
                <MessageSquarePlus size={16} /> Message a client
              </button>
            ) : null}
          </div>
        )}
      </div>

      {showCreate ? (
        <CreateChatModal
          clients={clients}
          creating={creating}
          onAddClient={onAddClient}
          onClose={() => setShowCreate(false)}
          onCreate={handleCreate}
        />
      ) : null}
    </div>
  );
}

const POLL_MS = 8000;

const MUTE_OPTIONS: { label: string; duration: CoachMuteDuration }[] = [
  { label: "Mute for 1 hour", duration: "1h" },
  { label: "Mute for 24 hours", duration: "24h" },
  { label: "Mute for 7 days", duration: "7d" },
  { label: "Mute forever", duration: "forever" },
];

function roomRules(roomType: CoachChatRoom["room_type"]): string {
  if (roomType === "announcement") return "Only you can post · members read";
  if (roomType === "ask") return "Members can share pics & form videos";
  if (roomType === "general" || roomType === "community") return "Everyone can chat · text only";
  return "Group chat";
}

function ChatDateDivider({ label }: { label: string }) {
  return (
    <div className="flex justify-center py-1">
      <span
        className="rounded-full px-3 py-1 text-[11px]"
        style={{ color: DASHBOARD.textFaint, background: DASHBOARD.card }}
      >
        {label}
      </span>
    </div>
  );
}

const COMPOSER_HEIGHT_MIN = 112;
const COMPOSER_HEIGHT_DEFAULT = 200;

function readStoredComposerHeight(storageKey: string): number {
  if (typeof window === "undefined") return COMPOSER_HEIGHT_DEFAULT;
  try {
    const raw = localStorage.getItem(storageKey);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n)) {
      return Math.max(COMPOSER_HEIGHT_MIN, n);
    }
  } catch {
    /* ignore */
  }
  return COMPOSER_HEIGHT_DEFAULT;
}

function composerHeightMax(): number {
  if (typeof window === "undefined") return 480;
  return Math.floor(window.innerHeight * 0.65);
}

function useResizableComposerHeight(storageKey: string) {
  const [height, setHeight] = useState(COMPOSER_HEIGHT_DEFAULT);
  const dragRef = useRef<{ startY: number; startH: number } | null>(null);

  useEffect(() => {
    setHeight(readStoredComposerHeight(storageKey));
  }, [storageKey]);

  const persistHeight = useCallback(
    (next: number) => {
      const clamped = Math.min(composerHeightMax(), Math.max(COMPOSER_HEIGHT_MIN, next));
      setHeight(clamped);
      try {
        localStorage.setItem(storageKey, String(clamped));
      } catch {
        /* ignore */
      }
    },
    [storageKey],
  );

  const onResizeHandleMouseDown = useCallback(
    (event: ReactMouseEvent) => {
      event.preventDefault();
      dragRef.current = { startY: event.clientY, startH: height };
      const onMove = (ev: MouseEvent) => {
        if (!dragRef.current) return;
        const delta = dragRef.current.startY - ev.clientY;
        persistHeight(dragRef.current.startH + delta);
      };
      const onUp = () => {
        dragRef.current = null;
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };
      document.body.style.cursor = "ns-resize";
      document.body.style.userSelect = "none";
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [height, persistHeight],
  );

  return { height, onResizeHandleMouseDown };
}

function ResizableChatComposer({
  storageKey,
  style,
  handleClassName,
  children,
}: {
  storageKey: string;
  style?: CSSProperties;
  handleClassName?: string;
  children: React.ReactNode;
}) {
  const { height, onResizeHandleMouseDown } = useResizableComposerHeight(storageKey);

  return (
    <div className="flex shrink-0 flex-col overflow-hidden" style={{ height, ...style }}>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Drag to resize message composer"
        title="Drag to resize"
        onMouseDown={onResizeHandleMouseDown}
        className={
          handleClassName ??
          "flex h-[7px] shrink-0 cursor-ns-resize items-center justify-center border-t border-white/[0.08] hover:bg-white/[0.04]"
        }
      >
        <span className="pointer-events-none h-[3px] w-9 rounded-full bg-white/25" />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
    </div>
  );
}

function DirectClientChat({
  coachId,
  clientId,
  clientName,
  cohortClient = null,
  onOpenProgram,
  onOpenProfile,
  onOpenCheckIns,
  onThreadOpened,
  onReplyStateChanged,
  onMessageActivity,
  highlightMessageId = null,
  onHighlightHandled,
  hasReminder,
  onToggleReminder,
  onBack,
}: {
  coachId: string;
  clientId: string;
  clientName: string;
  cohortClient?: CohortClient | null;
  onOpenProgram?: () => void;
  onOpenProfile?: () => void;
  onOpenCheckIns?: () => void;
  onThreadOpened?: (clientId: string) => void;
  onReplyStateChanged?: (clientId: string, state: DirectReplyState) => void;
  onMessageActivity?: (clientId: string) => void;
  highlightMessageId?: string | null;
  onHighlightHandled?: () => void;
  hasReminder: boolean;
  onToggleReminder: () => void;
  onBack?: () => void;
}) {
  const threadCacheKey = `${coachId}:${clientId}`;
  const cachedThread = directThreadCache.get(threadCacheKey);
  const [messages, setMessages] = useState<CoachRoomChatMessage[]>(
    () => cachedThread?.messages ?? [],
  );
  const [meId, setMeId] = useState(() => cachedThread?.current_user_id ?? "");
  const [loading, setLoading] = useState(() => !cachedThread);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [replyingTo, setReplyingTo] = useState<CoachRoomChatMessage | null>(null);
  const [sending, setSending] = useState(false);
  const [sendingVoice, setSendingVoice] = useState(false);
  const [voice, setVoice] = useState<CoachVoiceStatus | null>(null);
  const [suggestion, setSuggestion] = useState<{ forId: string; text: string } | null>(null);
  const [suggestBusy, setSuggestBusy] = useState(false);
  const [suggestError, setSuggestError] = useState(false);
  const [suggestHiddenFor, setSuggestHiddenFor] = useState<string | null>(null);
  const suggestReqFor = useRef<string | null>(null);
  const [nudgeOptions, setNudgeOptions] = useState<CoachNudgeOption[] | null>(null);
  const [nudgeBusy, setNudgeBusy] = useState(false);
  const [nudgeError, setNudgeError] = useState(false);
  const [nudgesHidden, setNudgesHidden] = useState(false);
  const nudgeReqFor = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const draftRef = useRef<HTMLTextAreaElement | null>(null);
  const contextPanelRef = useRef<HTMLElement | null>(null);
  const contextTriggerRef = useRef<HTMLButtonElement | null>(null);
  const messageMutationVersionRef = useRef(0);
  const latestLoadRequestRef = useRef(0);
  const lastOpenedMessageRef = useRef<string | null>(null);
  const [flashMessageId, setFlashMessageId] = useState<string | null>(null);
  const handledHighlightRef = useRef<string | null>(null);
  const [callOpen, setCallOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);

  // The thread is "awaiting the coach" when its newest message is from the
  // client; that message id keys the auto-drafted suggestion.
  const lastMessage = messages.length ? messages[messages.length - 1] : null;
  const awaitingReplyToId =
    lastMessage && !lastMessage.author.is_coach ? lastMessage.id : null;
  // Coach already messaged (or empty thread) — surface proactive nudge picks.
  const waitingOnClient = !loading && messages.length > 0 && !awaitingReplyToId;
  const conversationStatus = loading
    ? "Loading conversation…"
    : messages.length === 0
      ? "New conversation"
      : awaitingReplyToId
        ? "Needs reply"
        : "Waiting for client";

  const closeContext = useCallback(() => {
    setContextOpen(false);
    window.requestAnimationFrame(() => contextTriggerRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!contextOpen) return;
    const overlayMedia = window.matchMedia("(max-width: 1279px)");
    if (!overlayMedia.matches) return;
    const frame = window.requestAnimationFrame(() => {
      const target = contextPanelRef.current
        ? focusableElements(contextPanelRef.current)[0]
        : null;
      target?.focus();
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeContext();
        return;
      }
      if (event.key !== "Tab" || !contextPanelRef.current) return;
      const focusable = focusableElements(contextPanelRef.current);
      if (focusable.length === 0) {
        event.preventDefault();
        contextPanelRef.current.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    const onBreakpointChange = (event: MediaQueryListEvent) => {
      if (!event.matches) setContextOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    overlayMedia.addEventListener("change", onBreakpointChange);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      overlayMedia.removeEventListener("change", onBreakpointChange);
    };
  }, [closeContext, contextOpen]);

  const nudgeReason = useMemo(() => {
    if (cohortClient) {
      const [snap] = getInactiveClients([cohortClient]);
      if (snap?.primaryReason && snap.primaryReason !== "waiting_on_you") {
        return snap.primaryReason;
      }
      if (cohortClient.created_at) {
        const age = Date.now() - new Date(cohortClient.created_at).getTime();
        if (Number.isFinite(age) && age < 14 * 86400000) return "onboarding";
      }
    }
    return waitingOnClient ? "waiting_on_reply" : "no_workouts";
  }, [cohortClient, waitingOnClient]);

  const fetchSuggestion = useCallback(
    async (forId: string) => {
      suggestReqFor.current = forId;
      setSuggestBusy(true);
      setSuggestError(false);
      try {
        const res = await suggestClientReply(clientId);
        if (suggestReqFor.current === forId) {
          setSuggestion({ forId, text: res.suggestion });
        }
      } catch {
        if (suggestReqFor.current === forId) {
          setSuggestion(null);
          setSuggestError(true);
        }
      } finally {
        if (suggestReqFor.current === forId) setSuggestBusy(false);
      }
    },
    [clientId],
  );

  const fetchNudges = useCallback(async () => {
    const reqId = `${clientId}:${nudgeReason}`;
    nudgeReqFor.current = reqId;
    setNudgeBusy(true);
    setNudgeError(false);
    const localFallback = (): CoachNudgeOption[] =>
      buildLocalNudgeOptions(
        cohortClient
          ? {
              preferred_name: cohortClient.preferred_name,
              name: cohortClient.name ?? clientDisplayName(cohortClient),
            }
          : { name: "there" },
        nudgeReason,
      );
    try {
      const res = await suggestClientNudges(clientId, nudgeReason);
      if (nudgeReqFor.current !== reqId) return;
      const options = res.options ?? [];
      setNudgeOptions(options.length >= 2 ? options : localFallback());
    } catch {
      if (nudgeReqFor.current === reqId) {
        // Keep the composer usable even when the draft API is down.
        setNudgeOptions(localFallback());
        setNudgeError(false);
      }
    } finally {
      if (nudgeReqFor.current === reqId) setNudgeBusy(false);
    }
  }, [clientId, cohortClient, nudgeReason]);

  useEffect(() => {
    if (!awaitingReplyToId || loading) return;
    if (suggestHiddenFor === awaitingReplyToId) return;
    if (suggestion?.forId === awaitingReplyToId) return;
    if (suggestReqFor.current === awaitingReplyToId) return;
    void fetchSuggestion(awaitingReplyToId);
  }, [awaitingReplyToId, fetchSuggestion, loading, suggestHiddenFor, suggestion?.forId]);

  useEffect(() => {
    setNudgesHidden(false);
    setNudgeOptions(null);
    setNudgeError(false);
    nudgeReqFor.current = null;
  }, [clientId]);

  useEffect(() => {
    if (!waitingOnClient || nudgesHidden || loading) return;
    if (nudgeOptions != null || nudgeBusy) return;
    void fetchNudges();
  }, [waitingOnClient, nudgesHidden, loading, nudgeOptions, nudgeBusy, fetchNudges]);

  const patchMessageLike = useCallback(
    (messageId: string, patch: Pick<CoachRoomChatMessage, "like_count" | "liked_by_me">) => {
      setMessages((prev) =>
        prev.map((item) => (item.id === messageId ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editBusy, setEditBusy] = useState(false);

  const startEditMessage = useCallback((message: CoachRoomChatMessage) => {
    setEditingMessageId(message.id);
    setEditDraft(message.content || "");
  }, []);

  const cancelEditMessage = useCallback(() => {
    setEditingMessageId(null);
    setEditDraft("");
  }, []);

  const saveEditMessage = useCallback(async () => {
    if (!editingMessageId || editBusy) return;
    const text = prepareChatContent(editDraft);
    if (!text) return;
    messageMutationVersionRef.current += 1;
    setEditBusy(true);
    try {
      const updated = await editClientDirectMessage(clientId, editingMessageId, text);
      messageMutationVersionRef.current += 1;
      setMessages((prev) =>
        prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
      );
      cancelEditMessage();
      setError(null);
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn't save your edit.");
    } finally {
      setEditBusy(false);
    }
  }, [cancelEditMessage, clientId, editBusy, editDraft, editingMessageId]);

  const load = useCallback(
    async (initial: boolean) => {
      const hasCachedThread = directThreadCache.has(threadCacheKey);
      if (initial && !hasCachedThread) setLoading(true);
      const mutationVersion = messageMutationVersionRef.current;
      const requestId = ++latestLoadRequestRef.current;
      const cacheGeneration = coachChatCacheGeneration;
      try {
        const thread = await getClientDirectMessages(clientId);
        if (
          cacheGeneration !== coachChatCacheGeneration ||
          mutationVersion !== messageMutationVersionRef.current ||
          requestId !== latestLoadRequestRef.current
        ) {
          return;
        }
        setMeId(thread.current_user_id);
        setMessages(thread.messages);
        cacheRecent(directThreadCache, threadCacheKey, thread, 50);
        const latest = thread.messages[thread.messages.length - 1] ?? null;
        onReplyStateChanged?.(clientId, {
          awaiting: Boolean(latest && !latest.author.is_coach),
          preview:
            latest && !latest.author.is_coach
              ? chatMessageListPreview(latest)
              : null,
          at: latest?.created_at ?? null,
        });
        setError(null);
        const openedMessageKey = latest?.id ?? "__empty__";
        if (lastOpenedMessageRef.current !== openedMessageKey) {
          lastOpenedMessageRef.current = openedMessageKey;
          onThreadOpened?.(clientId);
        }
      } catch (e) {
        if (initial) {
          setError(e instanceof CoachingApiError ? e.message : "Couldn't load this chat.");
        }
      } finally {
        if (initial && !hasCachedThread) setLoading(false);
      }
    },
    [clientId, onReplyStateChanged, onThreadOpened, threadCacheKey],
  );

  useEffect(() => {
    void load(true);
    const timer = window.setInterval(() => void load(false), POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!loading) {
      cacheRecent(
        directThreadCache,
        threadCacheKey,
        { current_user_id: meId, messages },
        50,
      );
    }
  }, [loading, meId, messages, threadCacheKey]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, loading]);

  // Deep-link from the program editor's "From recent messages" card: scroll the
  // source message into view and flash it. Runs once per target id.
  useEffect(() => {
    const target = highlightMessageId;
    if (!target || loading) return;
    if (handledHighlightRef.current === target) return;
    if (!messages.some((m) => m.id === target)) return;
    handledHighlightRef.current = target;
    window.requestAnimationFrame(() => {
      const el = scrollRef.current?.querySelector(`[data-message-id="${target}"]`);
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      setFlashMessageId(target);
      window.setTimeout(
        () => setFlashMessageId((cur) => (cur === target ? null : cur)),
        2200,
      );
      onHighlightHandled?.();
    });
  }, [highlightMessageId, loading, messages, onHighlightHandled]);

  const send = useCallback(async () => {
    const text = prepareChatContent(draft);
    if (!text || sending) return;
    const replyToMessageId = replyingTo?.id;
    const savedReply = replyingTo;
    messageMutationVersionRef.current += 1;
    setSending(true);
    setDraft("");
    setReplyingTo(null);
    try {
      const message = await sendClientDirectMessage(clientId, text, { replyToMessageId });
      messageMutationVersionRef.current += 1;
      setMessages((prev) => [...prev, message]);
      setError(null);
      setNudgesHidden(true);
      onMessageActivity?.(clientId);
    } catch (e) {
      setDraft(text);
      if (savedReply) setReplyingTo(savedReply);
      setError(e instanceof CoachingApiError ? e.message : "Couldn't send. Try again.");
    } finally {
      setSending(false);
    }
  }, [clientId, draft, onMessageActivity, replyingTo, sending]);

  // Voice-clone availability decides whether the mic button shows at all.
  useEffect(() => {
    let active = true;
    fetchCoachVoice()
      .then((status) => {
        if (active) setVoice(status);
      })
      .catch(() => {
        if (active) setVoice(null);
      });
    return () => {
      active = false;
    };
  }, []);

  /** Send the typed draft to this client as audio in the coach's own voice. */
  const sendVoice = useCallback(async () => {
    const text = prepareChatContent(draft);
    if (!text || sending || sendingVoice) return;
    messageMutationVersionRef.current += 1;
    setSendingVoice(true);
    setDraft("");
    setReplyingTo(null);
    try {
      const result = await sendClientsVoiceMessage([clientId], text);
      const message = result.messages[0];
      if (message) {
        messageMutationVersionRef.current += 1;
        setMessages((prev) => [...prev, message]);
      }
      setError(null);
      setNudgesHidden(true);
      onMessageActivity?.(clientId);
    } catch (e) {
      setDraft(text);
      setError(
        e instanceof CoachingApiError
          ? formatVoiceError(e)
          : "Couldn't send that as a voice message.",
      );
    } finally {
      setSendingVoice(false);
    }
  }, [clientId, draft, onMessageActivity, sending, sendingVoice]);

  const startReply = useCallback((message: CoachRoomChatMessage) => {
    setReplyingTo(message);
    window.requestAnimationFrame(() => draftRef.current?.focus());
  }, []);

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden">
      <CoachPrivateCallOverlay
        clientId={clientId}
        open={callOpen}
        peerLabel={clientName}
        cohortClient={cohortClient}
        onOpenProgram={onOpenProgram}
        onOpenProfile={onOpenProfile}
        onOpenCheckIns={onOpenCheckIns}
        onClose={() => setCallOpen(false)}
      />
      <ScheduleCallModal
        open={scheduleOpen}
        clients={cohortClient ? [cohortClient] : []}
        presetClientId={clientId}
        presetClientName={clientName}
        onClose={() => setScheduleOpen(false)}
        onSaved={() => setScheduleOpen(false)}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" style={{ background: DASHBOARD.pageBg }}>
      {/* Thread header */}
      <div
        className="flex shrink-0 items-center gap-3 border-b border-white/[0.08] px-[22px] py-3.5"
      >
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            title="Back to inbox"
            aria-label="Back to inbox"
            className="-ml-1.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition hover:bg-white/[0.06] hover:text-white"
            style={{ color: DASHBOARD.textMuted }}
          >
            <ArrowLeft size={18} />
          </button>
        ) : null}
        <span
          className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full text-[13px] font-bold text-white"
          style={{ background: "#2a2a30" }}
        >
          {cohortClient
            ? clientInitials(cohortClient)
            : clientName
                .split(/\s+/)
                .filter(Boolean)
                .slice(0, 2)
                .map((p) => p[0])
                .join("")
                .toUpperCase() || "?"}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14.5px] font-bold" style={{ color: DASHBOARD.text }}>
            {clientName}
          </p>
          <p className="mt-0.5 truncate text-[11.5px]" style={{ color: DASHBOARD.textMuted }}>
            {conversationStatus}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            ref={contextTriggerRef}
            type="button"
            onClick={() => setContextOpen(true)}
            title="Client details"
            aria-label={`Open ${clientName}'s details`}
            aria-expanded={contextOpen}
            aria-controls={`direct-client-context-${clientId}`}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#1f1f22] transition hover:text-white xl:hidden"
            style={{ color: DASHBOARD.textMuted }}
          >
            <UserRound size={15} />
          </button>
          <button
            type="button"
            onClick={() => setScheduleOpen(true)}
            title="Schedule a call"
            aria-label={`Schedule a call with ${clientName}`}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#1f1f22] transition hover:text-white"
            style={{ color: DASHBOARD.textMuted }}
          >
            <CalendarPlus size={15} />
          </button>
          <button
            type="button"
            onClick={() => {
              preloadPrivateCallAgora();
              setCallOpen(true);
            }}
            title="Start video call"
            aria-label={`Start a video call with ${clientName}`}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#1f1f22] transition hover:text-white"
            style={{ color: DASHBOARD.textMuted }}
          >
            <Video size={15} />
          </button>
          <button
            type="button"
            onClick={onToggleReminder}
            title={hasReminder ? "Clear reminder" : "Remind me"}
            aria-label={hasReminder ? `Clear reminder for ${clientName}` : `Set reminder for ${clientName}`}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#1f1f22] transition"
            style={{
              color: hasReminder ? DASHBOARD.yellow : DASHBOARD.textMuted,
            }}
          >
            <Bell size={14} className={hasReminder ? "fill-current" : undefined} />
          </button>
        </div>
      </div>

      {loading ? (
        <div
          className="flex flex-1 items-center justify-center"
          style={{ color: DASHBOARD.textMuted }}
        >
          <Loader2 className="mr-2 animate-spin" size={16} /> Loading messages…
        </div>
      ) : error && messages.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-[14px]" style={{ color: DASHBOARD.textSecondary }}>
            {error}
          </p>
          <button
            type="button"
            onClick={() => void load(true)}
            className="rounded-lg border border-white/10 bg-[#1f1f22] px-4 py-2 text-[13px] font-medium"
            style={{ color: DASHBOARD.text }}
          >
            Try again
          </button>
        </div>
      ) : (
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-[22px] py-[22px]">
          {messages.length === 0 ? (
            <p className="pt-16 text-center text-[13px]" style={{ color: DASHBOARD.textMuted }}>
              Send a private message — training updates, questions, and check-ins live here.
            </p>
          ) : (
            messages.map((m, index) => {
              const dayKey = messageDayKey(m.created_at);
              const prevDayKey =
                index > 0 ? messageDayKey(messages[index - 1]?.created_at ?? null) : null;
              const showDivider = dayKey && dayKey !== prevDayKey;
              const isGroupStart = chatMessageGroupStart(messages, index);
              return (
                <div key={m.id} data-message-id={m.id}>
                  {showDivider ? (
                    <ChatDateDivider label={formatMessageDayDivider(m.created_at)} />
                  ) : null}
                  <div
                    className={
                      flashMessageId === m.id
                        ? "rounded-2xl ring-2 transition-all duration-500"
                        : "transition-all duration-500"
                    }
                    style={
                      flashMessageId === m.id
                        ? {
                            background: "rgba(255,90,20,0.1)",
                            boxShadow: `0 0 0 2px ${DASHBOARD.accent}99`,
                          }
                        : undefined
                    }
                  >
                    <CoachingChatMessageRow
                      message={m}
                      meId={meId}
                      isGroupStart={isGroupStart}
                      layout="bubbles"
                      onReply={() => startReply(m)}
                      onLikeChange={(patch) => patchMessageLike(m.id, patch)}
                      editing={editingMessageId === m.id}
                      editValue={editingMessageId === m.id ? editDraft : ""}
                      onEditStart={() => startEditMessage(m)}
                      onEditChange={setEditDraft}
                      onEditSave={() => void saveEditMessage()}
                      onEditCancel={cancelEditMessage}
                      editBusy={editBusy && editingMessageId === m.id}
                      attachments={
                        m.attachments.length > 0 ? (
                          <ChatMessageAttachments
                            attachments={m.attachments}
                            messageType={m.message_type}
                          />
                        ) : null
                      }
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {error && messages.length > 0 ? (
        <p className="px-4 py-1.5 text-center text-[12px] text-red-400">{error}</p>
      ) : null}

      {replyingTo ? (
        <ChatReplyComposeBar message={replyingTo} onClear={() => setReplyingTo(null)} />
      ) : null}

      {/* Suggested reply / nudges + composer */}
      <ResizableChatComposer
        storageKey="fitfo.coach.directComposerHeight"
        style={{ background: DASHBOARD.sidebarBg }}
      >
        <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-[22px] pt-3.5">
        {waitingOnClient && !nudgesHidden ? (
          <div
            className="shrink-0 rounded-[10px] border px-3.5 py-[11px]"
            style={{
              background: "rgba(255,90,20,0.06)",
              borderColor: "rgba(255,90,20,0.16)",
            }}
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <p
                className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.03em]"
                style={{ color: DASHBOARD.accentSoft }}
              >
                <Sparkles size={13} />
                Recommended nudges
              </p>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  title="Refresh nudges"
                  disabled={nudgeBusy}
                  onClick={() => void fetchNudges()}
                  className="rounded p-1 transition disabled:opacity-40"
                  style={{ color: DASHBOARD.textMuted }}
                >
                  <RefreshCw size={13} className={nudgeBusy ? "animate-spin" : undefined} />
                </button>
                <button
                  type="button"
                  title="Dismiss nudges"
                  onClick={() => setNudgesHidden(true)}
                  className="rounded p-1 transition"
                  style={{ color: DASHBOARD.textMuted }}
                >
                  <X size={13} />
                </button>
              </div>
            </div>
            {nudgeBusy && !nudgeOptions?.length ? (
              <p
                className="inline-flex items-center gap-2 text-[13px]"
                style={{ color: DASHBOARD.textMuted }}
              >
                <Loader2 className="animate-spin" size={13} />
                Drafting nudges…
              </p>
            ) : nudgeError && !nudgeOptions?.length ? (
              <button
                type="button"
                onClick={() => {
                  setNudgeOptions(null);
                  void fetchNudges();
                }}
                className="text-[13px] font-medium underline-offset-2 hover:underline"
                style={{ color: DASHBOARD.textSecondary }}
              >
                Couldn&apos;t draft nudges — try again
              </button>
            ) : (
              <ul className="space-y-2">
                {(nudgeOptions ?? []).map((opt) => (
                  <li
                    key={`${opt.label}:${opt.body.slice(0, 24)}`}
                    className="flex items-start gap-2 rounded-lg border border-white/10 bg-black/20 px-2.5 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p
                        className="text-[10px] font-bold uppercase tracking-wide"
                        style={{ color: DASHBOARD.textMuted }}
                      >
                        {opt.label}
                      </p>
                      <p
                        className="mt-0.5 whitespace-pre-wrap text-[13px] leading-relaxed"
                        style={{ color: "#d4d4d8" }}
                      >
                        {opt.body}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDraft(opt.body);
                        window.requestAnimationFrame(() => draftRef.current?.focus());
                      }}
                      className="shrink-0 rounded-[7px] px-2.5 py-1.5 text-[12px] font-bold"
                      style={{
                        background: "rgba(255,90,20,0.14)",
                        color: DASHBOARD.accentSoft,
                      }}
                    >
                      Use
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}

        {awaitingReplyToId && suggestHiddenFor !== awaitingReplyToId ? (
          <div
            className="flex shrink-0 items-start gap-2.5 rounded-[10px] border px-3.5 py-[11px]"
            style={{
              background: "rgba(255,90,20,0.06)",
              borderColor: "rgba(255,90,20,0.16)",
            }}
          >
            <Sparkles
              size={15}
              className="mt-0.5 shrink-0"
              style={{ color: DASHBOARD.accentSoft }}
            />
            <div className="min-w-0 flex-1">
              <div className="mb-0.5 flex items-center justify-between gap-2">
                <p
                  className="text-[11px] font-bold uppercase tracking-[0.03em]"
                  style={{ color: DASHBOARD.accentSoft }}
                >
                  Suggested reply
                </p>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    title="Write a new suggestion"
                    disabled={suggestBusy}
                    onClick={() => void fetchSuggestion(awaitingReplyToId)}
                    className="rounded p-1 transition disabled:opacity-40"
                    style={{ color: DASHBOARD.textMuted }}
                  >
                    <RefreshCw size={13} className={suggestBusy ? "animate-spin" : undefined} />
                  </button>
                  <button
                    type="button"
                    title="Dismiss suggestion"
                    onClick={() => setSuggestHiddenFor(awaitingReplyToId)}
                    className="rounded p-1 transition"
                    style={{ color: DASHBOARD.textMuted }}
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>
              {suggestBusy ? (
                <p
                  className="inline-flex items-center gap-2 text-[13px]"
                  style={{ color: DASHBOARD.textMuted }}
                >
                  <Loader2 className="animate-spin" size={13} />
                  Drafting a reply…
                </p>
              ) : suggestion?.forId === awaitingReplyToId ? (
                <p
                  className="whitespace-pre-wrap text-[13px] leading-relaxed"
                  style={{ color: "#d4d4d8" }}
                >
                  {suggestion.text}
                </p>
              ) : suggestError ? (
                <button
                  type="button"
                  onClick={() => void fetchSuggestion(awaitingReplyToId)}
                  className="text-[13px] font-medium underline-offset-2 hover:underline"
                  style={{ color: DASHBOARD.textSecondary }}
                >
                  Couldn&apos;t draft a reply — try again
                </button>
              ) : null}
            </div>
            {suggestion?.forId === awaitingReplyToId && !suggestBusy ? (
              <button
                type="button"
                onClick={() => {
                  setDraft(suggestion.text);
                  setSuggestHiddenFor(awaitingReplyToId);
                  window.requestAnimationFrame(() => draftRef.current?.focus());
                }}
                className="shrink-0 rounded-[7px] px-3 py-1.5 text-[12px] font-bold"
                style={{
                  background: "rgba(255,90,20,0.14)",
                  color: DASHBOARD.accentSoft,
                }}
              >
                Use
              </button>
            ) : null}
          </div>
        ) : null}
        </div>

        <div className="shrink-0 px-[22px] pb-3.5 pt-2">
          <div className="flex items-end gap-2">
            {voice?.configured && voice.has_voice ? (
              <button
                type="button"
                title="Send as a voice message in your voice"
                aria-label="Send as voice message"
                disabled={!prepareChatContent(draft) || sending || sendingVoice}
                onClick={() => void sendVoice()}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-40"
                style={{
                  borderColor: DASHBOARD.borderStrong,
                  color: DASHBOARD.textMuted,
                  background: DASHBOARD.card,
                }}
              >
                {sendingVoice ? (
                  <Loader2 className="animate-spin" size={17} />
                ) : (
                  <Mic size={17} />
                )}
              </button>
            ) : null}
            <textarea
              ref={draftRef}
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder={`Message ${clientName.split(" ")[0] || clientName}…`}
              className="min-h-11 max-h-32 w-full flex-1 resize-none overflow-y-auto rounded-xl border px-3.5 py-2.5 text-[13.5px] outline-none placeholder:text-text-muted"
              style={{
                color: DASHBOARD.text,
                background: DASHBOARD.card,
                borderColor: DASHBOARD.borderStrong,
              }}
            />
            <button
              type="button"
              disabled={!prepareChatContent(draft) || sending || sendingVoice}
              onClick={() => void send()}
              className="inline-flex h-11 shrink-0 items-center justify-center rounded-xl px-4 text-[13px] font-bold text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              style={{ background: DASHBOARD.accent }}
            >
              {sending ? <Loader2 className="animate-spin" size={14} /> : null}
              Send
            </button>
          </div>
        </div>
        </div>
      </ResizableChatComposer>
      </div>

      {contextOpen ? (
        <button
          type="button"
          onClick={closeContext}
          aria-hidden
          tabIndex={-1}
          className="absolute inset-0 z-20 bg-black/55 xl:hidden"
          aria-label="Close client details"
        />
      ) : null}

      <DirectMessageClientContext
        panelRef={contextPanelRef}
        id={`direct-client-context-${clientId}`}
        clientId={clientId}
        cohortClient={cohortClient}
        meId={meId}
        messages={messages}
        onOpenProgram={onOpenProgram}
        onOpenProfile={onOpenProfile}
        onOpenCheckIns={onOpenCheckIns}
        onClose={closeContext}
        className={`absolute inset-y-0 right-0 z-30 shadow-2xl xl:static xl:z-auto xl:shadow-none ${
          contextOpen ? "" : "max-xl:hidden"
        }`}
      />
    </div>
  );
}

/**
 * Native chat surface for shared rooms (announcements/general/ask) with
 * coach moderation: delete any message, mute members on a timer.
 */
function NativeRoomChat({
  coachId,
  room,
  onBack,
}: {
  coachId: string;
  room: CoachChatRoom;
  onBack?: () => void;
}) {
  const threadCacheKey = `${coachId}:${room.id}`;
  const cachedThread = sharedThreadCache.get(threadCacheKey);
  const [messages, setMessages] = useState<CoachRoomChatMessage[]>(
    () => cachedThread?.messages ?? [],
  );
  const [meId, setMeId] = useState(() => cachedThread?.current_user_id ?? "");
  const [mutes, setMutes] = useState<CoachMemberMute[]>(
    () => cachedThread?.member_mutes ?? [],
  );
  const [allowUploads, setAllowUploads] = useState(
    () => cachedThread?.allow_uploads ?? false,
  );
  const [loading, setLoading] = useState(() => !cachedThread);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [replyingTo, setReplyingTo] = useState<CoachRoomChatMessage | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendingVoice, setSendingVoice] = useState(false);
  const [voice, setVoice] = useState<CoachVoiceStatus | null>(null);
  const [muteMenuFor, setMuteMenuFor] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const draftRef = useRef<HTMLTextAreaElement | null>(null);
  const threadMutationVersionRef = useRef(0);
  const latestLoadRequestRef = useRef(0);

  const patchMessageLike = useCallback(
    (messageId: string, patch: Pick<CoachRoomChatMessage, "like_count" | "liked_by_me">) => {
      threadMutationVersionRef.current += 1;
      setMessages((prev) =>
        prev.map((item) => (item.id === messageId ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editBusy, setEditBusy] = useState(false);

  const startEditMessage = useCallback((message: CoachRoomChatMessage) => {
    setEditingMessageId(message.id);
    setEditDraft(message.content || "");
  }, []);

  const cancelEditMessage = useCallback(() => {
    setEditingMessageId(null);
    setEditDraft("");
  }, []);

  const saveEditMessage = useCallback(async () => {
    if (!editingMessageId || editBusy) return;
    const text = prepareChatContent(editDraft);
    if (!text) return;
    threadMutationVersionRef.current += 1;
    setEditBusy(true);
    try {
      const updated = await editRoomMessage(room.id, editingMessageId, text);
      threadMutationVersionRef.current += 1;
      setMessages((prev) =>
        prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
      );
      cancelEditMessage();
      setError(null);
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn't save your edit.");
    } finally {
      setEditBusy(false);
    }
  }, [cancelEditMessage, editBusy, editDraft, editingMessageId, room.id]);

  const mutedClientIds = useMemo(() => new Set(mutes.map((m) => m.client_id)), [mutes]);

  const load = useCallback(
    async (initial: boolean) => {
      const hasCachedThread = sharedThreadCache.has(threadCacheKey);
      if (initial && !hasCachedThread) setLoading(true);
      const mutationVersion = threadMutationVersionRef.current;
      const requestId = ++latestLoadRequestRef.current;
      const cacheGeneration = coachChatCacheGeneration;
      try {
        const thread = await getRoomMessages(room.id);
        if (
          cacheGeneration !== coachChatCacheGeneration ||
          mutationVersion !== threadMutationVersionRef.current ||
          requestId !== latestLoadRequestRef.current
        ) {
          return;
        }
        setMeId(thread.current_user_id);
        setMessages(thread.messages);
        setMutes(thread.member_mutes ?? []);
        setAllowUploads(thread.allow_uploads);
        cacheRecent(sharedThreadCache, threadCacheKey, thread, 30);
        setError(null);
      } catch (e) {
        if (initial) {
          setError(e instanceof CoachingApiError ? e.message : "Couldn’t load this chat.");
        }
      } finally {
        if (initial && !hasCachedThread) setLoading(false);
      }
    },
    [room.id, threadCacheKey],
  );

  useEffect(() => {
    void load(true);
    const timer = window.setInterval(() => void load(false), POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!loading) {
      cacheRecent(
        sharedThreadCache,
        threadCacheKey,
        {
          current_user_id: meId,
          allow_uploads: allowUploads,
          messages,
          member_mutes: mutes,
        },
        30,
      );
    }
  }, [allowUploads, loading, meId, messages, mutes, room, threadCacheKey]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, loading]);

  useEffect(() => {
    if (!pendingFile) {
      setPendingPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(pendingFile);
    setPendingPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingFile]);

  const clearPendingFile = useCallback(() => {
    setPendingFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  const onPickFile = useCallback((file: File | null) => {
    if (!file) return;
    setPendingFile(file);
    setError(null);
  }, []);

  const send = useCallback(async () => {
    const text = prepareChatContent(draft);
    if ((!text && !pendingFile) || sending) return;
    const replyToMessageId = replyingTo?.id;
    const savedReply = replyingTo;
    threadMutationVersionRef.current += 1;
    setSending(true);
    const savedDraft = draft;
    const savedFile = pendingFile;
    setDraft("");
    setReplyingTo(null);
    clearPendingFile();
    try {
      const message = savedFile
        ? await sendRoomMessageWithMedia(room.id, savedFile, text)
        : await sendRoomMessage(room.id, text, { replyToMessageId });
      threadMutationVersionRef.current += 1;
      setMessages((prev) => [...prev, message]);
      setError(null);
    } catch (e) {
      setDraft(savedDraft);
      if (savedFile) setPendingFile(savedFile);
      if (savedReply) setReplyingTo(savedReply);
      setError(e instanceof CoachingApiError ? e.message : "Couldn’t send. Try again.");
    } finally {
      setSending(false);
    }
  }, [clearPendingFile, draft, pendingFile, replyingTo, room.id, sending]);

  // Voice-clone availability decides whether the mic button shows at all.
  useEffect(() => {
    let active = true;
    fetchCoachVoice()
      .then((status) => {
        if (active) setVoice(status);
      })
      .catch(() => {
        if (active) setVoice(null);
      });
    return () => {
      active = false;
    };
  }, []);

  /** Send the typed draft as an audio note in the coach's cloned voice. */
  const sendVoice = useCallback(async () => {
    const text = prepareChatContent(draft);
    if (!text || sending || sendingVoice) return;
    threadMutationVersionRef.current += 1;
    setSendingVoice(true);
    const savedDraft = draft;
    setDraft("");
    setReplyingTo(null);
    try {
      const message = await sendRoomVoiceMessage(room.id, text);
      threadMutationVersionRef.current += 1;
      setMessages((prev) => [...prev, message]);
      setError(null);
    } catch (e) {
      setDraft(savedDraft);
      setError(
        e instanceof CoachingApiError
          ? formatVoiceError(e)
          : "Couldn’t send that as a voice message.",
      );
    } finally {
      setSendingVoice(false);
    }
  }, [draft, room.id, sending, sendingVoice]);

  const startReply = useCallback((message: CoachRoomChatMessage) => {
    setReplyingTo(message);
    window.requestAnimationFrame(() => draftRef.current?.focus());
  }, []);

  const removeMessage = useCallback(
    async (messageId: string) => {
      if (!window.confirm("Delete this message for everyone?")) return;
      threadMutationVersionRef.current += 1;
      try {
        await deleteRoomMessage(room.id, messageId);
        threadMutationVersionRef.current += 1;
        setMessages((prev) => prev.filter((m) => m.id !== messageId));
      } catch (e) {
        setError(e instanceof CoachingApiError ? e.message : "Couldn’t delete the message.");
      }
    },
    [room.id],
  );

  const applyMute = useCallback(async (clientId: string, duration: CoachMuteDuration) => {
    setMuteMenuFor(null);
    threadMutationVersionRef.current += 1;
    try {
      const result = await setMemberMute({ client_id: clientId, muted: true, duration });
      threadMutationVersionRef.current += 1;
      setMutes((prev) => [
        ...prev.filter((m) => m.client_id !== clientId),
        { coach_id: "", client_id: clientId, muted_until: result.muted_until },
      ]);
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn’t mute this member.");
    }
  }, []);

  const unmute = useCallback(async (clientId: string) => {
    threadMutationVersionRef.current += 1;
    try {
      await setMemberMute({ client_id: clientId, muted: false });
      threadMutationVersionRef.current += 1;
      setMutes((prev) => prev.filter((m) => m.client_id !== clientId));
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn’t unmute this member.");
    }
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-border-soft px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-muted transition hover:bg-surface-muted hover:text-text-primary lg:hidden"
              aria-label="Back to inbox"
            >
              <ArrowLeft size={18} />
            </button>
          ) : null}
          <div className="min-w-0">
          <p className="text-[14px] font-semibold text-text-primary">{room.name}</p>
          <p className="text-[12px] text-text-muted">{roomRules(room.room_type)}</p>
          </div>
        </div>
        {mutes.length > 0 ? (
          <span className="text-[12px] text-text-muted">
            {mutes.length} muted member{mutes.length === 1 ? "" : "s"}
          </span>
        ) : null}
      </div>

      {loading ? (
        <div className="flex flex-1 items-center justify-center text-text-muted">
          <Loader2 className="mr-2 animate-spin" size={16} /> Loading messages…
        </div>
      ) : error && messages.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-[14px] text-text-secondary">{error}</p>
          <button
            type="button"
            onClick={() => void load(true)}
            className="rounded-full border border-border-soft px-4 py-2 text-[13px] font-medium text-text-primary transition hover:bg-surface-muted"
          >
            Try again
          </button>
        </div>
      ) : (
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {messages.length === 0 ? (
            <p className="pt-16 text-center text-[13px] text-text-muted">
              {room.room_type === "announcement"
                ? "Post your first announcement — members will see it here."
                : "No messages yet."}
            </p>
          ) : (
            messages.map((m, index) => {
              const mine = m.author.id === meId;
              const clientId = m.author.client_id;
              const isMuted = Boolean(clientId && mutedClientIds.has(clientId));
              const dayKey = messageDayKey(m.created_at);
              const prevDayKey = index > 0 ? messageDayKey(messages[index - 1]?.created_at ?? null) : null;
              const showDivider = dayKey && dayKey !== prevDayKey;
              const isGroupStart = chatMessageGroupStart(messages, index);
              return (
                <div key={m.id}>
                  {showDivider ? (
                    <ChatDateDivider label={formatMessageDayDivider(m.created_at)} />
                  ) : null}
                  <CoachingChatMessageRow
                    message={m}
                    meId={meId}
                    isGroupStart={isGroupStart}
                    onReply={() => startReply(m)}
                    onLikeChange={(patch) => patchMessageLike(m.id, patch)}
                    editing={editingMessageId === m.id}
                    editValue={editingMessageId === m.id ? editDraft : ""}
                    onEditStart={() => startEditMessage(m)}
                    onEditChange={setEditDraft}
                    onEditSave={() => void saveEditMessage()}
                    onEditCancel={cancelEditMessage}
                    editBusy={editBusy && editingMessageId === m.id}
                    nameBadges={
                      isMuted ? (
                        <span className="rounded bg-surface-muted px-1.5 py-px text-[9px] font-bold tracking-wider text-text-muted">
                          MUTED
                        </span>
                      ) : null
                    }
                    headerActions={
                      isGroupStart ? (
                        <>
                          {!mine && clientId ? (
                            isMuted ? (
                              <button
                                type="button"
                                title={`Unmute ${m.author.name}`}
                                onClick={() => void unmute(clientId)}
                                className="rounded p-1 text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
                              >
                                <Volume2 size={14} />
                              </button>
                            ) : (
                              <button
                                type="button"
                                title={`Mute ${m.author.name}`}
                                onClick={() => setMuteMenuFor(muteMenuFor === m.id ? null : m.id)}
                                className="rounded p-1 text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
                              >
                                <VolumeX size={14} />
                              </button>
                            )
                          ) : null}
                          <button
                            type="button"
                            title="Delete message"
                            onClick={() => void removeMessage(m.id)}
                            className="rounded p-1 text-text-muted transition hover:bg-surface-muted hover:text-red-400"
                          >
                            <Trash2 size={14} />
                          </button>
                          {muteMenuFor === m.id && clientId ? (
                            <div className="absolute right-0 top-7 z-10 w-44 overflow-hidden rounded-xl border border-border-soft bg-bg shadow-2xl">
                              {MUTE_OPTIONS.map((option) => (
                                <button
                                  key={option.duration}
                                  type="button"
                                  onClick={() => void applyMute(clientId, option.duration)}
                                  className="block w-full px-3.5 py-2 text-left text-[13px] text-text-primary transition hover:bg-surface-muted"
                                >
                                  {option.label}
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </>
                      ) : null
                    }
                    secondaryActions={
                      !isGroupStart ? (
                        <div className="relative mr-1 flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                          {!mine && clientId ? (
                            isMuted ? (
                              <button
                                type="button"
                                title={`Unmute ${m.author.name}`}
                                onClick={() => void unmute(clientId)}
                                className="rounded p-1 text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
                              >
                                <Volume2 size={14} />
                              </button>
                            ) : (
                              <button
                                type="button"
                                title={`Mute ${m.author.name}`}
                                onClick={() => setMuteMenuFor(muteMenuFor === m.id ? null : m.id)}
                                className="rounded p-1 text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
                              >
                                <VolumeX size={14} />
                              </button>
                            )
                          ) : null}
                          <button
                            type="button"
                            title="Delete message"
                            onClick={() => void removeMessage(m.id)}
                            className="rounded p-1 text-text-muted transition hover:bg-surface-muted hover:text-red-400"
                          >
                            <Trash2 size={14} />
                          </button>
                          {muteMenuFor === m.id && clientId ? (
                            <div className="absolute right-0 bottom-7 z-10 w-44 overflow-hidden rounded-xl border border-border-soft bg-bg shadow-2xl">
                              {MUTE_OPTIONS.map((option) => (
                                <button
                                  key={option.duration}
                                  type="button"
                                  onClick={() => void applyMute(clientId, option.duration)}
                                  className="block w-full px-3.5 py-2 text-left text-[13px] text-text-primary transition hover:bg-surface-muted"
                                >
                                  {option.label}
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ) : null
                    }
                    attachments={
                      m.attachments.length > 0 ? (
                        <ChatMessageAttachments
                          attachments={m.attachments}
                          messageType={m.message_type}
                        />
                      ) : null
                    }
                  />
                </div>
              );
            })
          )}
        </div>
      )}

      {error && messages.length > 0 ? (
        <p className="px-4 py-1.5 text-center text-[12px] text-red-400">{error}</p>
      ) : null}

      {replyingTo ? (
        <ChatReplyComposeBar message={replyingTo} onClear={() => setReplyingTo(null)} />
      ) : null}

      <ResizableChatComposer
        storageKey="fitfo.coach.roomComposerHeight"
        handleClassName="flex h-[7px] shrink-0 cursor-ns-resize items-center justify-center border-t border-border-soft hover:bg-white/[0.04]"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {pendingFile ? (
            <div className="border-b border-border-soft px-4 py-2">
              <div className="flex items-center gap-3 rounded-xl border border-border-soft bg-surface-muted px-3 py-2">
                {pendingPreviewUrl && pendingFile.type.startsWith("image/") ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={pendingPreviewUrl}
                    alt=""
                    className="h-12 w-12 shrink-0 rounded-lg object-cover"
                  />
                ) : (
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-surface text-text-muted">
                    <Paperclip size={18} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-text-primary">
                    {pendingFile.name}
                  </p>
                  <p className="text-[11px] text-text-muted">
                    {pendingFile.type.startsWith("video/") ? "Form video" : "Photo"} ready to send
                  </p>
                </div>
                <button
                  type="button"
                  onClick={clearPendingFile}
                  className="rounded-lg p-1.5 text-text-muted transition hover:bg-surface hover:text-text-primary"
                  aria-label="Remove attachment"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
          ) : null}

          <div className="flex min-h-0 flex-1 items-end gap-2 px-4 py-3">
        {allowUploads ? (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif,video/mp4,video/quicktime,video/x-m4v"
              className="hidden"
              onChange={(e) => onPickFile(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={sending}
              title="Attach a photo or form video"
              className="inline-flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl border border-border-soft text-text-secondary transition hover:border-primary/40 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Paperclip size={18} />
            </button>
          </>
        ) : null}
        <textarea
          ref={draftRef}
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={
            allowUploads
              ? "Message or attach a photo or video…"
              : room.room_type === "announcement"
                ? "Post an announcement…"
                : "Message…"
          }
          className="min-h-[42px] flex-1 resize-none overflow-y-auto rounded-xl border border-border-soft bg-surface-muted px-3.5 py-2.5 text-[14px] text-text-primary outline-none focus:border-primary"
        />
        {voice?.configured && voice.has_voice ? (
          <button
            type="button"
            disabled={!prepareChatContent(draft) || sending || sendingVoice}
            onClick={() => void sendVoice()}
            title="Send this as a voice message in your voice"
            aria-label="Send as voice message"
            className="inline-flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl border border-border-soft text-text-secondary transition hover:border-primary/40 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
          >
            {sendingVoice ? (
              <Loader2 className="animate-spin" size={18} />
            ) : (
              <Mic size={18} />
            )}
          </button>
        ) : null}
        <button
          type="button"
          disabled={(!prepareChatContent(draft) && !pendingFile) || sending || sendingVoice}
          onClick={() => void send()}
          className="inline-flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl bg-primary text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {sending ? <Loader2 className="animate-spin" size={16} /> : <SendHorizontal size={16} />}
        </button>
          </div>
        </div>
      </ResizableChatComposer>
    </div>
  );
}

function CreateChatModal({
  clients,
  creating,
  onAddClient,
  onClose,
  onCreate,
}: {
  clients: CohortClient[];
  creating: boolean;
  onAddClient?: () => void;
  onClose: () => void;
  onCreate: (name: string, roomType: CoachChatRoom["room_type"], clientIds: string[]) => void;
}) {
  const [name, setName] = useState("");
  const [selectedClientIds, setSelectedClientIds] = useState<string[]>([]);

  const selectClients = (ids: string[]) => {
    const nextIds = ids.slice(-1);
    setSelectedClientIds(nextIds);

    if (!name.trim()) {
      const client = clients.find((item) => item.id === nextIds[0]);
      const clientName = client?.preferred_name || client?.name;
      if (clientName) setName(`Chat with ${clientName}`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border-soft bg-bg p-6 shadow-2xl">
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <h2 className="text-[18px] font-semibold text-text-primary">Message a client</h2>
          <p className="mt-1 text-[13px] text-text-secondary">
            Start a private chat. Announcements, General, and Ask are already set up for everyone.
          </p>

          <label className="mt-5 block text-[13px] font-medium text-text-primary">Name</label>
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Chat with Alex"
            className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface px-3.5 py-2.5 text-[14px] text-text-primary outline-none focus:border-primary"
          />

          <div className="mt-5">
            <div className="flex items-center justify-between gap-3">
              <label className="text-[13px] font-medium text-text-primary">Choose client</label>
              {onAddClient ? (
                <button
                  type="button"
                  onClick={onAddClient}
                  className="text-[12.5px] font-medium text-primary hover:underline"
                >
                  Add new client
                </button>
              ) : null}
            </div>
            <p className="mt-1 text-[12.5px] text-text-muted">
              Select the client you want to message privately.
            </p>
            <div className="mt-3">
              <ClientRosterPicker
                clients={clients}
                selectedIds={selectedClientIds}
                onChange={selectClients}
                emptyMessage="No clients yet. Add someone to your roster before starting a chat."
              />
            </div>
          </div>
        </div>

        <div className="mt-4 flex shrink-0 justify-end gap-2.5 border-t border-border-soft pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-border-soft px-4 py-2 text-[14px] font-medium text-text-secondary"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={creating || !name.trim() || selectedClientIds.length !== 1}
            onClick={() => onCreate(name.trim(), "private", selectedClientIds)}
            className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2 text-[14px] font-semibold text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {creating ? <Loader2 className="animate-spin" size={15} /> : null}
            {creating ? "Creating…" : "Start chat"}
          </button>
        </div>
      </div>
    </div>
  );
}
