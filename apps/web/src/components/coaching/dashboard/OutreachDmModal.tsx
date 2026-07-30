"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Send, X } from "lucide-react";

import { prepareChatContent } from "@/lib/chatContent";
import {
  CoachingApiError,
  getClientDirectMessages,
  getRoomMessages,
  sendClientDirectMessage,
  sendRoomMessage,
  type CoachRoomChatMessage,
  type WebinarRecipient,
} from "@/lib/coachingApi";
import {
  ChatMessageAttachments,
  chatMessageGroupStart,
  CoachingChatMessageRow,
} from "../CoachingChatMessage";
import { DASHBOARD } from "./dashboardTheme";

const POLL_MS = 8000;

export type OutreachDmTarget = {
  clientName: string;
  clientAvatarUrl: string | null;
  coachingClientId: string | null;
  dmThreadId: string | null;
  audience?: WebinarRecipient["audience"];
};

export function OutreachDmModal({
  target,
  onClose,
}: {
  target: OutreachDmTarget;
  onClose: () => void;
}) {
  const [messages, setMessages] = useState<CoachRoomChatMessage[]>([]);
  const [meId, setMeId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const draftRef = useRef<HTMLTextAreaElement | null>(null);

  const clientId = (target.coachingClientId || "").trim();
  const threadId = (target.dmThreadId || "").trim();
  const canPost = Boolean(clientId || threadId);

  const load = useCallback(
    async (initial: boolean) => {
      if (!clientId && !threadId) {
        setError("No DM thread for this person yet.");
        setLoading(false);
        return;
      }
      if (initial) setLoading(true);
      try {
        if (clientId) {
          const thread = await getClientDirectMessages(clientId);
          setMeId(thread.current_user_id);
          setMessages(thread.messages);
        } else {
          const thread = await getRoomMessages(threadId);
          setMeId(thread.current_user_id);
          setMessages(thread.messages);
        }
        setError(null);
      } catch (e) {
        if (initial) {
          setError(e instanceof CoachingApiError ? e.message : "Couldn't load this chat.");
        }
      } finally {
        if (initial) setLoading(false);
      }
    },
    [clientId, threadId],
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    window.requestAnimationFrame(() => draftRef.current?.focus());
  }, []);

  const send = useCallback(async () => {
    const text = prepareChatContent(draft);
    if (!text || sending || !canPost) return;
    setSending(true);
    setDraft("");
    try {
      const message = clientId
        ? await sendClientDirectMessage(clientId, text)
        : await sendRoomMessage(threadId, text);
      setMessages((prev) => [...prev, message]);
      setError(null);
    } catch (e) {
      setDraft(text);
      setError(e instanceof CoachingApiError ? e.message : "Couldn't send. Try again.");
    } finally {
      setSending(false);
    }
  }, [canPost, clientId, draft, sending, threadId]);

  const initials =
    target.clientName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0])
      .join("")
      .toUpperCase() || "?";

  const segmentLabel =
    target.audience === "no_show" ? "No-show" : target.audience === "attended" ? "Joined" : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`DM with ${target.clientName}`}
      onClick={onClose}
    >
      <div
        className="flex h-[min(720px,90vh)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{ background: DASHBOARD.pageBg, borderColor: DASHBOARD.border }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex shrink-0 items-center gap-3 border-b px-4 py-3.5"
          style={{ borderColor: DASHBOARD.border, background: DASHBOARD.sidebarBg }}
        >
          {target.clientAvatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={target.clientAvatarUrl}
              alt=""
              className="h-9 w-9 rounded-full object-cover"
            />
          ) : (
            <span
              className="flex h-9 w-9 items-center justify-center rounded-full text-[12px] font-bold text-white"
              style={{ background: DASHBOARD.elevated }}
            >
              {initials}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-[14.5px] font-bold" style={{ color: DASHBOARD.text }}>
              {target.clientName}
            </p>
            {segmentLabel ? (
              <p className="text-[11px]" style={{ color: DASHBOARD.textMuted }}>
                Outreach · {segmentLabel}
              </p>
            ) : (
              <p className="text-[11px]" style={{ color: DASHBOARD.textMuted }}>
                Direct message
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close DM"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border transition"
            style={{
              borderColor: DASHBOARD.border,
              background: DASHBOARD.elevated,
              color: DASHBOARD.textMuted,
            }}
          >
            <X size={16} />
          </button>
        </div>

        {loading ? (
          <div
            className="flex flex-1 items-center justify-center text-[13px]"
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
              className="rounded-lg px-4 py-2 text-[13px] font-medium"
              style={{ background: DASHBOARD.elevated, color: DASHBOARD.text }}
            >
              Try again
            </button>
          </div>
        ) : (
          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {messages.length === 0 ? (
              <p className="pt-16 text-center text-[13px]" style={{ color: DASHBOARD.textMuted }}>
                No messages yet — follow up from here.
              </p>
            ) : (
              messages.map((m, index) => (
                <div key={m.id}>
                  <CoachingChatMessageRow
                    message={m}
                    meId={meId}
                    isGroupStart={chatMessageGroupStart(messages, index)}
                    layout="bubbles"
                    onReply={() => draftRef.current?.focus()}
                    onLikeChange={(patch) => {
                      setMessages((prev) =>
                        prev.map((item) => (item.id === m.id ? { ...item, ...patch } : item)),
                      );
                    }}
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
              ))
            )}
          </div>
        )}

        {error && messages.length > 0 ? (
          <p className="px-4 py-1.5 text-center text-[12px]" style={{ color: DASHBOARD.red }}>
            {error}
          </p>
        ) : null}

        <div
          className="shrink-0 border-t px-4 py-3"
          style={{ borderColor: DASHBOARD.border, background: DASHBOARD.sidebarBg }}
        >
          <div className="flex items-end gap-2">
            <textarea
              ref={draftRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              rows={2}
              placeholder={canPost ? "Write a reply…" : "Chat unavailable"}
              disabled={!canPost || sending}
              className="min-h-[44px] max-h-32 flex-1 resize-none rounded-xl border px-3.5 py-2.5 text-[13.5px] outline-none disabled:opacity-50"
              style={{
                background: DASHBOARD.card,
                borderColor: DASHBOARD.border,
                color: DASHBOARD.text,
              }}
            />
            <button
              type="button"
              onClick={() => void send()}
              disabled={!canPost || sending || !prepareChatContent(draft)}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl disabled:opacity-40"
              style={{ background: DASHBOARD.accent, color: "#000" }}
              aria-label="Send message"
            >
              {sending ? <Loader2 className="animate-spin" size={16} /> : <Send size={16} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
