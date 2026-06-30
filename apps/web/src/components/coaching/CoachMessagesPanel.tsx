"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MessageSquarePlus, Hash, Megaphone, Loader2, UserRound, HelpCircle } from "lucide-react";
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
  fetchChatConfig,
  fetchChatToken,
  listChatRooms,
  type CoachChatConfig,
  type CoachChatRoom,
  type CohortClient,
} from "@/lib/coachingApi";
import { ClientRosterPicker } from "./ClientRosterPicker";
import { FitfoChatEmptyState } from "./FitfoChatEmptyState";
import { hideWhopChatEmptyState, whopChatHasMessages } from "@/lib/whopChatDom";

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
  onInitialClientHandled,
}: {
  clients: CohortClient[];
  onAddClient?: () => void;
  initialClientId?: string | null;
  onInitialClientHandled?: () => void;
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
        setRooms(sortRooms(list));
        setActiveRoomId((prev) => prev ?? sortRooms(list)[0]?.id ?? null);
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
      setActiveRoomId(existing.id);
      onInitialClientHandled?.();
      return;
    }

    openingClientRef.current = initialClientId;
    const client = clients.find((item) => item.id === initialClientId);
    const clientName = client?.preferred_name || client?.name || "Client";
    void createChatRoom({
      name: `Chat with ${clientName}`,
      room_type: "private",
      client_id: initialClientId,
    })
      .then(({ room }) => {
        setRooms((prev) => sortRooms([room, ...prev]));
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
    rooms,
  ]);

  const activeRoom = rooms.find((r) => r.id === activeRoomId) ?? null;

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
        setRooms((prev) => sortRooms([room, ...prev]));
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
    <div className="flex h-[calc(100vh-9rem)] gap-1.5">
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
          {rooms.length === 0 ? (
            <p className="px-2 py-6 text-center text-[13px] text-text-muted">
              Setting up your coaching chats…
            </p>
          ) : (
            rooms.map((room) => {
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
            })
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

        {activeRoom?.whop_channel_id && elements ? (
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
