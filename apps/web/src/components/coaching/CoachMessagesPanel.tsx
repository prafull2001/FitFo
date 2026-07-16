"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MessageSquarePlus,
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
  Paperclip,
  Video,
  X,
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
  fetchChatConfig,
  fetchChatToken,
  getClientDirectMessages,
  getRoomMessages,
  listChatRooms,
  sendClientDirectMessage,
  sendRoomMessage,
  sendRoomMessageWithMedia,
  setMemberMute,
  suggestClientReply,
  type CoachChatConfig,
  type CoachChatRoom,
  type CoachMemberMute,
  type CoachMuteDuration,
  type CoachRoomChatMessage,
  type CohortClient,
} from "@/lib/coachingApi";
import { ClientRosterPicker } from "./ClientRosterPicker";
import { CoachPrivateCallOverlay } from "@/components/calls/CoachPrivateCallOverlay";
import { preloadPrivateCallAgora } from "@/lib/agoraPrivateCall";
import { DirectMessageClientContext } from "./DirectMessageClientContext";
import { FitfoChatEmptyState } from "./FitfoChatEmptyState";
import {
  ChatReplyComposeBar,
  CoachingChatMessageRow,
  chatMessageGroupStart,
} from "./CoachingChatMessage";
import { hideWhopChatEmptyState, whopChatHasMessages } from "@/lib/whopChatDom";
import {
  formatMessageDayDivider,
  isChatImageAttachment,
  isChatVideoAttachment,
  messageDayKey,
} from "@/lib/coachingChatFormat";
import { useCoachingChatReminders } from "@/lib/coachingChatReminders";

type WhopElementsHandle = ReturnType<typeof loadWhopElements>;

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

function clientDisplayName(client: CohortClient): string {
  return client.preferred_name || client.name || "Client";
}

function directMessageRecency(
  client: CohortClient,
  roomUpdatedAtByClientId?: ReadonlyMap<string, string>,
): number {
  const raw =
    roomUpdatedAtByClientId?.get(client.id) ||
    client.last_direct_message_at ||
    client.pending_message_at ||
    null;
  if (!raw) return 0;
  const t = new Date(raw).getTime();
  return Number.isFinite(t) ? t : 0;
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

export function CoachMessagesPanel({
  clients,
  onAddClient,
  initialClientId,
  initialMessageId,
  onInitialMessageHandled,
  onInitialClientHandled,
  onClientUnreadCleared,
  onOpenClientProgram,
  onOpenClientProfile,
  onOpenClientCheckIns,
  containerClassName = "flex h-[calc(100vh-9rem)] gap-1.5",
}: {
  clients: CohortClient[];
  onAddClient?: () => void;
  initialClientId?: string | null;
  /** When set, open the thread and scroll/flash this message (e.g. from a program-editor reminder). */
  initialMessageId?: string | null;
  onInitialMessageHandled?: () => void;
  onInitialClientHandled?: () => void;
  onClientUnreadCleared?: (clientId: string) => void;
  onOpenClientProgram?: (clientId: string) => void;
  onOpenClientProfile?: (clientId: string) => void;
  onOpenClientCheckIns?: (clientId: string) => void;
  /** Override the root layout classes — lets host shells size this to their own chrome. */
  containerClassName?: string;
}) {
  const [elements, setElements] = useState<WhopElementsHandle | null>(null);
  const [config, setConfig] = useState<CoachChatConfig | null>(null);
  const [rooms, setRooms] = useState<CoachChatRoom[]>([]);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showEmptyOverlay, setShowEmptyOverlay] = useState(true);
  const [openingDirectClientId, setOpeningDirectClientId] = useState<string | null>(null);
  const [localDmActivity, setLocalDmActivity] = useState<Map<string, string>>(() => new Map());
  const { hasReminder, toggleReminder } = useCoachingChatReminders();
  const initialized = useRef(false);
  const openingClientRef = useRef<string | null>(null);
  const chatHostRef = useRef<HTMLDivElement | null>(null);

  // Whop elements must initialize on the client only (touches window).
  useEffect(() => {
    setElements(loadWhopElements());
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const cfg = await fetchChatConfig();
      setConfig(cfg);
      if (cfg.enabled) {
        const { rooms: list } = await listChatRooms();
        const normalized = dedupePrivateRooms(list);
        setRooms(normalized);
        setActiveRoomId((prev) => {
          if (prev && normalized.some((room) => room.id === prev)) return prev;
          return normalized.find((room) => room.room_type !== "private")?.id ?? null;
        });
      }
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Could not load chat.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    void load();
  }, [load]);

  useEffect(() => {
    if (!initialClientId || loading || !config?.enabled) return;
    if (openingClientRef.current === initialClientId) return;

    const existing = rooms.find(
      (room) => room.room_type === "private" && room.client_id === initialClientId,
    );
    if (existing) {
      onClientUnreadCleared?.(initialClientId);
      setActiveRoomId(existing.id);
      onInitialClientHandled?.();
      return;
    }

    openingClientRef.current = initialClientId;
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
  }, []);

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
      {/* Rooms rail */}
      <aside className="flex w-60 shrink-0 flex-col rounded-xl border border-border-soft bg-surface">
        <div className="flex items-center justify-between border-b border-border-soft px-4 py-3">
          <span className="text-[13px] font-semibold text-text-primary">Chats</span>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            disabled={!config?.can_create_rooms}
            title={config?.can_create_rooms ? "Message a client" : "Set WHOP_CHAT_APP_ID to create chats"}
            className="rounded-lg p-1.5 text-text-secondary transition hover:bg-surface-muted hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-40"
          >
            <MessageSquarePlus size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {sharedRooms.length === 0 && directClients.length === 0 ? (
            <p className="px-2 py-6 text-center text-[13px] text-text-muted">
              Setting up your coaching chats…
            </p>
          ) : (
            <>
              {sharedRooms.length > 0 ? (
                <div className="mb-3">
                  <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                    Community
                  </p>
                  {sharedRooms.map((room) => {
                    const active = room.id === activeRoomId;
                    const Icon = roomIcon(room.room_type);
                    const isStandard = STANDARD_SHARED_TYPES.has(room.room_type);
                    return (
                      <button
                        key={room.id}
                        type="button"
                        onClick={() => setActiveRoomId(room.id)}
                        className={`group flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-[14px] transition ${
                          active
                            ? "bg-primary-soft text-primary-soft-text"
                            : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
                        }`}
                      >
                        <Icon size={15} className={active ? "text-primary" : "text-text-muted"} />
                        <span className="flex-1 truncate">{room.name}</span>
                        {!isStandard ? (
                          <span
                            role="button"
                            tabIndex={0}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleArchive(room.id);
                            }}
                            className="hidden text-[11px] text-text-muted hover:text-red-400 group-hover:inline"
                          >
                            Archive
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {directClients.length > 0 ? (
                <div>
                  <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                    Direct messages
                  </p>
                  {directClients.map((client) => {
                    const room = rooms.find(
                      (item) => item.room_type === "private" && item.client_id === client.id,
                    );
                    const active =
                      activeDirectClientId === client.id ||
                      Boolean(room && room.id === activeRoomId);
                    const opening = openingDirectClientId === client.id;
                    const name = clientDisplayName(client);
                    const reminded = hasReminder(client.id);
                    return (
                      <button
                        key={client.id}
                        type="button"
                        disabled={opening}
                        onClick={() => void openDirectClient(client.id)}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-[14px] transition disabled:opacity-60 ${
                          active
                            ? "bg-primary-soft text-primary-soft-text"
                            : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
                        }`}
                      >
                        <UserRound size={15} className={active ? "text-primary" : "text-text-muted"} />
                        <span className="flex-1 truncate">{name}</span>
                        {reminded ? (
                          <Bell
                            size={14}
                            className={`shrink-0 ${active ? "text-primary" : "text-amber-400"}`}
                            aria-label="Reminder set"
                          />
                        ) : null}
                        {(client.unread_message_count ?? 0) > 0 ? (
                          <span className="rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-semibold text-black">
                            {client.unread_message_count}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </>
          )}
        </div>
      </aside>

      {/* Chat surface */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border-soft bg-surface">
        {error ? (
          <div className="border-b border-red-500/30 bg-red-500/10 px-4 py-2.5 text-[13px] text-red-300">
            {error}
          </div>
        ) : null}

        {activeRoom?.room_type === "private" && activeDirectClientId && activeDirectClientName ? (
          <DirectClientChat
            key={activeDirectClientId}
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
            onMessageActivity={bumpDirectMessageActivity}
            highlightMessageId={initialMessageId ?? null}
            onHighlightHandled={onInitialMessageHandled}
            hasReminder={hasReminder(activeDirectClientId)}
            onToggleReminder={() => toggleReminder(activeDirectClientId)}
          />
        ) : activeRoom && activeRoomIsSharedNative ? (
          <NativeRoomChat key={activeRoom.id} room={activeRoom} />
        ) : activeRoom?.whop_channel_id && elements ? (
          <div className="relative min-h-0 flex-1">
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
            <MessageSquarePlus className="text-text-muted" size={28} />
            <p className="mt-3 text-[15px] font-medium text-text-primary">
              {rooms.length === 0 ? "Create your first chat" : "Select a chat"}
            </p>
            <p className="mt-1 max-w-sm text-[13px] text-text-secondary">
              Announcements, General, and Ask are shared with all clients. Start a private chat to message someone one-on-one.
            </p>
            {rooms.length === 0 && config?.can_create_rooms ? (
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="mt-5 inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-[14px] font-semibold text-black transition hover:opacity-90"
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

function ChatMessageAttachments({
  attachments,
  messageType,
}: {
  attachments: CoachRoomChatMessage["attachments"];
  messageType?: string;
}) {
  return attachments.map((a) => {
    if (isChatVideoAttachment(a, messageType)) {
      return (
        <video
          key={a.id}
          src={a.url}
          controls
          playsInline
          className="mt-1.5 max-h-80 max-w-sm rounded-xl"
        />
      );
    }
    if (isChatImageAttachment(a, messageType)) {
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={a.id}
          src={a.url}
          alt={a.filename || "Photo"}
          className="mt-1.5 max-h-80 max-w-sm rounded-xl object-cover"
        />
      );
    }
    return null;
  });
}

function ChatDateDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 py-1">
      <div className="h-px flex-1 bg-border-soft" />
      <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
        {label}
      </span>
      <div className="h-px flex-1 bg-border-soft" />
    </div>
  );
}

function DirectClientChat({
  clientId,
  clientName,
  cohortClient = null,
  onOpenProgram,
  onOpenProfile,
  onOpenCheckIns,
  onThreadOpened,
  onMessageActivity,
  highlightMessageId = null,
  onHighlightHandled,
  hasReminder,
  onToggleReminder,
}: {
  clientId: string;
  clientName: string;
  cohortClient?: CohortClient | null;
  onOpenProgram?: () => void;
  onOpenProfile?: () => void;
  onOpenCheckIns?: () => void;
  onThreadOpened?: (clientId: string) => void;
  onMessageActivity?: (clientId: string) => void;
  highlightMessageId?: string | null;
  onHighlightHandled?: () => void;
  hasReminder: boolean;
  onToggleReminder: () => void;
}) {
  const [messages, setMessages] = useState<CoachRoomChatMessage[]>([]);
  const [meId, setMeId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [replyingTo, setReplyingTo] = useState<CoachRoomChatMessage | null>(null);
  const [sending, setSending] = useState(false);
  const [suggestion, setSuggestion] = useState<{ forId: string; text: string } | null>(null);
  const [suggestBusy, setSuggestBusy] = useState(false);
  const [suggestError, setSuggestError] = useState(false);
  const [suggestHiddenFor, setSuggestHiddenFor] = useState<string | null>(null);
  const suggestReqFor = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const draftRef = useRef<HTMLTextAreaElement | null>(null);
  const [flashMessageId, setFlashMessageId] = useState<string | null>(null);
  const handledHighlightRef = useRef<string | null>(null);
  const [callOpen, setCallOpen] = useState(false);

  // The thread is "awaiting the coach" when its newest message is from the
  // client; that message id keys the auto-drafted suggestion.
  const lastMessage = messages.length ? messages[messages.length - 1] : null;
  const awaitingReplyToId =
    lastMessage && !lastMessage.author.is_coach ? lastMessage.id : null;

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

  useEffect(() => {
    if (!awaitingReplyToId || loading) return;
    if (suggestHiddenFor === awaitingReplyToId) return;
    if (suggestion?.forId === awaitingReplyToId) return;
    if (suggestReqFor.current === awaitingReplyToId) return;
    void fetchSuggestion(awaitingReplyToId);
  }, [awaitingReplyToId, fetchSuggestion, loading, suggestHiddenFor, suggestion?.forId]);

  const patchMessageLike = useCallback(
    (messageId: string, patch: Pick<CoachRoomChatMessage, "like_count" | "liked_by_me">) => {
      setMessages((prev) =>
        prev.map((item) => (item.id === messageId ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  const load = useCallback(
    async (initial: boolean) => {
      if (initial) setLoading(true);
      try {
        const thread = await getClientDirectMessages(clientId);
        setMeId(thread.current_user_id);
        setMessages(thread.messages);
        setError(null);
        onThreadOpened?.(clientId);
      } catch (e) {
        if (initial) {
          setError(e instanceof CoachingApiError ? e.message : "Couldn't load this chat.");
        }
      } finally {
        if (initial) setLoading(false);
      }
    },
    [clientId, onThreadOpened],
  );

  useEffect(() => {
    void load(true);
    const timer = window.setInterval(() => void load(false), POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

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
    const text = draft.trim();
    if (!text || sending) return;
    const replyToMessageId = replyingTo?.id;
    const savedReply = replyingTo;
    setSending(true);
    setDraft("");
    setReplyingTo(null);
    try {
      const message = await sendClientDirectMessage(clientId, text, { replyToMessageId });
      setMessages((prev) => [...prev, message]);
      setError(null);
      onMessageActivity?.(clientId);
    } catch (e) {
      setDraft(text);
      if (savedReply) setReplyingTo(savedReply);
      setError(e instanceof CoachingApiError ? e.message : "Couldn't send. Try again.");
    } finally {
      setSending(false);
    }
  }, [clientId, draft, onMessageActivity, replyingTo, sending]);

  const startReply = useCallback((message: CoachRoomChatMessage) => {
    setReplyingTo(message);
    window.requestAnimationFrame(() => draftRef.current?.focus());
  }, []);

  return (
    <div className="flex min-h-0 flex-1">
      <CoachPrivateCallOverlay
        clientId={clientId}
        open={callOpen}
        peerLabel={clientName}
        onClose={() => setCallOpen(false)}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="border-b border-border-soft px-4 py-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {onOpenProgram ? (
              <button
                type="button"
                onClick={onOpenProgram}
                className="truncate text-left text-[14px] font-semibold text-text-primary transition hover:text-primary"
              >
                {clientName}
              </button>
            ) : (
              <p className="truncate text-[14px] font-semibold text-text-primary">{clientName}</p>
            )}
            <p className="text-[12px] text-text-muted">
              {onOpenProgram ? "Private thread · click name to edit program" : "Private direct thread"}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                preloadPrivateCallAgora();
                setCallOpen(true);
              }}
              title="Start video call"
              className="inline-flex items-center gap-1.5 rounded-full border border-border-soft px-3 py-1.5 text-[12px] font-semibold text-text-secondary transition hover:border-primary/40 hover:text-primary"
            >
              <Video size={13} />
              Call
            </button>
            <button
              type="button"
              onClick={onToggleReminder}
              title={hasReminder ? "Clear reminder" : "Remind me to come back to this thread"}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-semibold transition ${
                hasReminder
                  ? "border-amber-400/50 bg-amber-400/10 text-amber-300"
                  : "border-border-soft text-text-secondary hover:border-amber-400/40 hover:text-amber-300"
              }`}
            >
              <Bell size={13} className={hasReminder ? "fill-current" : undefined} />
              {hasReminder ? "Reminder on" : "Remind me"}
            </button>
            {onOpenProgram ? (
              <button
                type="button"
                onClick={onOpenProgram}
                className="rounded-full border border-border-soft px-3 py-1.5 text-[12px] font-semibold text-text-secondary transition hover:border-primary/40 hover:text-primary"
              >
                Edit program
              </button>
            ) : null}
          </div>
        </div>
        {hasReminder ? (
          <p className="mt-2 text-[12px] text-amber-300/90">
            Reminder set — come back to this thread when you can.
          </p>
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
              Send a private message — training updates, questions, and check-ins live here.
            </p>
          ) : (
            messages.map((m, index) => {
              const dayKey = messageDayKey(m.created_at);
              const prevDayKey = index > 0 ? messageDayKey(messages[index - 1]?.created_at ?? null) : null;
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
                        ? "rounded-2xl bg-primary/10 ring-2 ring-primary/60 transition-all duration-500"
                        : "transition-all duration-500"
                    }
                  >
                    <CoachingChatMessageRow
                      message={m}
                      meId={meId}
                      isGroupStart={isGroupStart}
                      onReply={() => startReply(m)}
                      onLikeChange={(patch) => patchMessageLike(m.id, patch)}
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

      {awaitingReplyToId && suggestHiddenFor !== awaitingReplyToId ? (
        <div className="border-t border-primary/20 bg-primary/5 px-4 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-primary">
              <Sparkles size={12} />
              Suggested reply
            </p>
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Write a new suggestion"
                disabled={suggestBusy}
                onClick={() => void fetchSuggestion(awaitingReplyToId)}
                className="rounded-full p-1 text-text-muted transition hover:text-primary disabled:opacity-40"
              >
                <RefreshCw size={13} className={suggestBusy ? "animate-spin" : undefined} />
              </button>
              <button
                type="button"
                title="Dismiss suggestion"
                onClick={() => setSuggestHiddenFor(awaitingReplyToId)}
                className="rounded-full p-1 text-text-muted transition hover:text-text-primary"
              >
                <X size={13} />
              </button>
            </div>
          </div>
          {suggestBusy ? (
            <p className="mt-1.5 inline-flex items-center gap-2 text-[13px] text-text-muted">
              <Loader2 className="animate-spin" size={13} />
              Drafting a reply from the thread and client profile…
            </p>
          ) : suggestion?.forId === awaitingReplyToId ? (
            <>
              <p className="mt-1.5 whitespace-pre-wrap text-[13px] leading-snug text-text-primary">
                {suggestion.text}
              </p>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDraft(suggestion.text);
                    setSuggestHiddenFor(awaitingReplyToId);
                    window.requestAnimationFrame(() => draftRef.current?.focus());
                  }}
                  className="rounded-full bg-primary px-3.5 py-1.5 text-[12px] font-semibold text-black transition hover:opacity-90"
                >
                  Use reply
                </button>
                <p className="text-[11px] text-text-muted">Edit before sending — nothing sends automatically.</p>
              </div>
            </>
          ) : suggestError ? (
            <button
              type="button"
              onClick={() => void fetchSuggestion(awaitingReplyToId)}
              className="mt-1.5 text-[13px] font-medium text-text-secondary underline-offset-2 transition hover:text-primary hover:underline"
            >
              Couldn&apos;t draft a reply — try again
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="flex items-end gap-2 border-t border-border-soft px-4 py-3">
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
          placeholder={`Message ${clientName}…`}
          className="max-h-32 min-h-[42px] flex-1 resize-none rounded-xl border border-border-soft bg-surface-muted px-3.5 py-2.5 text-[14px] text-text-primary outline-none focus:border-primary"
        />
        <button
          type="button"
          disabled={!draft.trim() || sending}
          onClick={() => void send()}
          className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-xl bg-primary text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {sending ? <Loader2 className="animate-spin" size={16} /> : <SendHorizontal size={16} />}
        </button>
      </div>
      </div>

      <DirectMessageClientContext
        clientId={clientId}
        cohortClient={cohortClient}
        meId={meId}
        messages={messages}
        onOpenProgram={onOpenProgram}
        onOpenProfile={onOpenProfile}
        onOpenCheckIns={onOpenCheckIns}
      />
    </div>
  );
}

/**
 * Native chat surface for shared rooms (announcements/general/ask) with
 * coach moderation: delete any message, mute members on a timer.
 */
function NativeRoomChat({ room }: { room: CoachChatRoom }) {
  const [messages, setMessages] = useState<CoachRoomChatMessage[]>([]);
  const [meId, setMeId] = useState("");
  const [mutes, setMutes] = useState<CoachMemberMute[]>([]);
  const [allowUploads, setAllowUploads] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [replyingTo, setReplyingTo] = useState<CoachRoomChatMessage | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [muteMenuFor, setMuteMenuFor] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const draftRef = useRef<HTMLTextAreaElement | null>(null);

  const patchMessageLike = useCallback(
    (messageId: string, patch: Pick<CoachRoomChatMessage, "like_count" | "liked_by_me">) => {
      setMessages((prev) =>
        prev.map((item) => (item.id === messageId ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  const mutedClientIds = useMemo(() => new Set(mutes.map((m) => m.client_id)), [mutes]);

  const load = useCallback(
    async (initial: boolean) => {
      if (initial) setLoading(true);
      try {
        const thread = await getRoomMessages(room.id);
        setMeId(thread.current_user_id);
        setMessages(thread.messages);
        setMutes(thread.member_mutes ?? []);
        setAllowUploads(thread.allow_uploads);
        setError(null);
      } catch (e) {
        if (initial) {
          setError(e instanceof CoachingApiError ? e.message : "Couldn’t load this chat.");
        }
      } finally {
        if (initial) setLoading(false);
      }
    },
    [room.id],
  );

  useEffect(() => {
    void load(true);
    const timer = window.setInterval(() => void load(false), POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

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
    const text = draft.trim();
    if ((!text && !pendingFile) || sending) return;
    const replyToMessageId = replyingTo?.id;
    const savedReply = replyingTo;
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

  const startReply = useCallback((message: CoachRoomChatMessage) => {
    setReplyingTo(message);
    window.requestAnimationFrame(() => draftRef.current?.focus());
  }, []);

  const removeMessage = useCallback(
    async (messageId: string) => {
      if (!window.confirm("Delete this message for everyone?")) return;
      try {
        await deleteRoomMessage(room.id, messageId);
        setMessages((prev) => prev.filter((m) => m.id !== messageId));
      } catch (e) {
        setError(e instanceof CoachingApiError ? e.message : "Couldn’t delete the message.");
      }
    },
    [room.id],
  );

  const applyMute = useCallback(async (clientId: string, duration: CoachMuteDuration) => {
    setMuteMenuFor(null);
    try {
      const result = await setMemberMute({ client_id: clientId, muted: true, duration });
      setMutes((prev) => [
        ...prev.filter((m) => m.client_id !== clientId),
        { coach_id: "", client_id: clientId, muted_until: result.muted_until },
      ]);
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn’t mute this member.");
    }
  }, []);

  const unmute = useCallback(async (clientId: string) => {
    try {
      await setMemberMute({ client_id: clientId, muted: false });
      setMutes((prev) => prev.filter((m) => m.client_id !== clientId));
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn’t unmute this member.");
    }
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-border-soft px-4 py-2.5">
        <div>
          <p className="text-[14px] font-semibold text-text-primary">{room.name}</p>
          <p className="text-[12px] text-text-muted">{roomRules(room.room_type)}</p>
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

      {pendingFile ? (
        <div className="border-t border-border-soft px-4 py-2">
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

      <div className="flex items-end gap-2 border-t border-border-soft px-4 py-3">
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
          className="max-h-32 min-h-[42px] flex-1 resize-none rounded-xl border border-border-soft bg-surface-muted px-3.5 py-2.5 text-[14px] text-text-primary outline-none focus:border-primary"
        />
        <button
          type="button"
          disabled={(!draft.trim() && !pendingFile) || sending}
          onClick={() => void send()}
          className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-xl bg-primary text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {sending ? <Loader2 className="animate-spin" size={16} /> : <SendHorizontal size={16} />}
        </button>
      </div>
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
