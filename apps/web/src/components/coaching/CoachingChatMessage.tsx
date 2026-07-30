"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Heart, Pencil, Reply } from "lucide-react";

import type { CoachRoomChatMessage } from "@/lib/coachingApi";
import {
  formatMessageTime,
  isChatAudioAttachment,
  isChatImageAttachment,
  isChatVideoAttachment,
  messageDayKey,
} from "@/lib/coachingChatFormat";
import { replyPreviewText, shouldStartMessageGroup } from "@/lib/coachingChatMessageLayout";
import { toggleCoachChatMessageLike } from "@/lib/coachingApi";
import { DASHBOARD } from "./dashboard/dashboardTheme";

/** Shared image/video/audio render for inbox DMs and room chats. */
export function ChatMessageAttachments({
  attachments,
  messageType,
}: {
  attachments: CoachRoomChatMessage["attachments"];
  messageType?: string;
}) {
  return attachments.map((a) => {
    if (isChatAudioAttachment(a, messageType)) {
      return (
        <audio
          key={a.id}
          src={a.url}
          controls
          preload="metadata"
          className="mt-1.5 w-full max-w-[280px]"
        />
      );
    }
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

/** Strip U+FFFC placeholders (Genmoji/stickers → [OBJ] in some UIs). */
function displayChatContent(content: string | null | undefined): string {
  return (content || "").replace(/\uFFFC/g, "");
}

export function chatMessageGroupStart(
  messages: CoachRoomChatMessage[],
  index: number,
): boolean {
  const current = messages[index];
  if (!current) return true;
  const previous = index > 0 ? messages[index - 1] : null;
  if (
    previous &&
    messageDayKey(previous.created_at) !== messageDayKey(current.created_at)
  ) {
    return true;
  }
  return shouldStartMessageGroup(
    previous
      ? { id: previous.author.id, created_at: previous.created_at }
      : null,
    { id: current.author.id, created_at: current.created_at },
  );
}

function ChatReplyQuote({ replyTo }: { replyTo: NonNullable<CoachRoomChatMessage["reply_to"]> }) {
  const preview = replyPreviewText(replyTo.content);
  return (
    <div className="mb-1.5 flex items-stretch gap-2 rounded-lg border-l-2 border-primary/60 bg-surface-muted/60 px-2.5 py-1.5">
      <div className="min-w-0">
        <p className="text-[11px] font-semibold text-primary">{replyTo.author.name}</p>
        {preview ? (
          <p className="truncate text-[12px] text-text-muted">{preview}</p>
        ) : (
          <p className="text-[12px] italic text-text-muted">Attachment</p>
        )}
      </div>
    </div>
  );
}

export function MessageLikeButton({
  message,
  onChange,
}: {
  message: CoachRoomChatMessage;
  onChange: (patch: Pick<CoachRoomChatMessage, "like_count" | "liked_by_me">) => void;
}) {
  const [busy, setBusy] = useState(false);
  const liked = Boolean(message.liked_by_me);
  const count = message.like_count ?? 0;

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    const previous = { liked_by_me: liked, like_count: count };
    onChange({
      liked_by_me: !liked,
      like_count: Math.max(0, count + (liked ? -1 : 1)),
    });
    try {
      const result = await toggleCoachChatMessageLike(message.id);
      onChange({ liked_by_me: result.liked, like_count: result.like_count });
    } catch {
      onChange(previous);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={busy}
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
        liked
          ? "text-orange-400"
          : "text-text-muted hover:bg-surface-muted hover:text-text-secondary"
      }`}
      aria-pressed={liked}
      aria-label={liked ? "Unlike message" : "Like message"}
    >
      <Heart size={12} className={liked ? "fill-current" : undefined} />
      {count > 0 ? <span>{count}</span> : null}
    </button>
  );
}

function MessageReplyButton({ onReply }: { onReply: () => void }) {
  return (
    <button
      type="button"
      onClick={onReply}
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-text-muted opacity-0 transition group-hover:opacity-100 hover:bg-surface-muted hover:text-text-secondary"
      aria-label="Reply to message"
    >
      <Reply size={12} />
      Reply
    </button>
  );
}

export function coachCanEditMessage(message: CoachRoomChatMessage, meId: string): boolean {
  return (
    message.author.id === meId &&
    Boolean((message.content || "").trim()) &&
    message.message_type === "text" &&
    (message.attachments?.length ?? 0) === 0
  );
}

function MessageEditButton({ onEdit }: { onEdit: () => void }) {
  return (
    <button
      type="button"
      onClick={onEdit}
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-text-muted opacity-0 transition group-hover:opacity-100 hover:bg-surface-muted hover:text-text-secondary"
      aria-label="Edit message"
    >
      <Pencil size={12} />
      Edit
    </button>
  );
}

function MessageInlineEditor({
  value,
  onChange,
  onSave,
  onCancel,
  busy,
  bubbleStyle,
}: {
  value: string;
  onChange: (next: string) => void;
  onSave: () => void;
  onCancel: () => void;
  busy: boolean;
  bubbleStyle?: CSSProperties;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    ref.current?.focus();
    const el = ref.current;
    if (el) {
      el.selectionStart = el.value.length;
      el.selectionEnd = el.value.length;
    }
  }, []);

  return (
    <div
      className="max-w-[min(420px,85%)] rounded-[14px] px-3 py-2.5"
      style={bubbleStyle}
    >
      <textarea
        ref={ref}
        value={value}
        rows={3}
        disabled={busy}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onSave();
          }
        }}
        className="w-full resize-y bg-transparent text-[13.5px] leading-relaxed outline-none disabled:opacity-60"
      />
      <div className="mt-2 flex justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="rounded-md px-2.5 py-1 text-[11px] font-semibold opacity-80 hover:opacity-100 disabled:opacity-40"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy || !value.trim()}
          onClick={onSave}
          className="rounded-md bg-black/25 px-2.5 py-1 text-[11px] font-bold disabled:opacity-40"
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

export function ChatReplyComposeBar({
  message,
  onClear,
}: {
  message: CoachRoomChatMessage;
  onClear: () => void;
}) {
  const preview = replyPreviewText(message.content);
  return (
    <div className="flex items-start gap-2 border-t border-border-soft px-4 py-2">
      <div className="min-w-0 flex-1 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2">
        <p className="text-[11px] font-semibold text-primary">
          Replying to {message.author.name}
        </p>
        {preview ? (
          <p className="truncate text-[12px] text-text-secondary">{preview}</p>
        ) : (
          <p className="text-[12px] italic text-text-muted">Attachment</p>
        )}
      </div>
      <button
        type="button"
        onClick={onClear}
        className="shrink-0 rounded-lg px-2 py-1 text-[12px] font-medium text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
      >
        Cancel
      </button>
    </div>
  );
}

export function CoachingChatMessageRow({
  message,
  meId,
  isGroupStart,
  onReply,
  onLikeChange,
  headerActions,
  nameBadges,
  secondaryActions,
  attachments,
  layout = "thread",
  editing = false,
  editValue = "",
  onEditStart,
  onEditChange,
  onEditSave,
  onEditCancel,
  editBusy = false,
}: {
  message: CoachRoomChatMessage;
  meId: string;
  isGroupStart: boolean;
  onReply: () => void;
  onLikeChange: (patch: Pick<CoachRoomChatMessage, "like_count" | "liked_by_me">) => void;
  headerActions?: React.ReactNode;
  nameBadges?: React.ReactNode;
  secondaryActions?: React.ReactNode;
  attachments?: React.ReactNode;
  /** Inbox DM design uses left/right bubbles; shared rooms keep Slack-style thread. */
  layout?: "thread" | "bubbles";
  editing?: boolean;
  editValue?: string;
  onEditStart?: () => void;
  onEditChange?: (value: string) => void;
  onEditSave?: () => void;
  onEditCancel?: () => void;
  editBusy?: boolean;
}) {
  const mine = message.author.id === meId;
  const isCoach = Boolean(message.author.is_coach) || mine;
  const canEdit = coachCanEditMessage(message, meId);
  // 2:1: all coach messages on the right; label who sent when it's not you.
  const alignEnd = isCoach;

  if (layout === "bubbles") {
    const coachLabel = mine
      ? "You"
      : (message.author.name || "Coach").trim() || "Coach";
    const bubbleStyle = mine
      ? { background: "#ff5a14", color: "#0a0a0b" }
      : isCoach
        ? { background: "#3f2a22", color: "#f5d0b5", border: "1px solid rgba(255,90,20,0.35)" }
        : { background: "#1f1f22", color: "#e4e4e7" };

    return (
      <div
        className={`group flex flex-col ${alignEnd ? "items-end" : "items-start"} ${
          isGroupStart ? "mt-3.5 first:mt-0" : "mt-1"
        }`}
      >
        {isGroupStart && isCoach ? (
          <div
            className={`mb-1 flex max-w-[min(420px,85%)] items-center gap-1.5 ${
              alignEnd ? "flex-row-reverse" : ""
            }`}
          >
            <div
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[9px] font-bold"
              style={
                mine
                  ? { background: "rgba(255,90,20,0.25)", color: "#ff5a14" }
                  : { background: "rgba(255,90,20,0.12)", color: "#f5d0b5" }
              }
            >
              {coachLabel.slice(0, 1).toUpperCase()}
            </div>
            <span
              className="text-[11px] font-semibold"
              style={{ color: mine ? "#ff5a14" : "#f5d0b5" }}
            >
              {coachLabel}
            </span>
            {!mine ? (
              <span
                className="rounded px-1 py-px text-[9px] font-bold tracking-wider"
                style={{ background: "rgba(255,90,20,0.12)", color: "#ff8a4c" }}
              >
                COACH
              </span>
            ) : null}
          </div>
        ) : null}
        {message.reply_to ? (
          <div className="mb-1 max-w-[min(420px,85%)]">
            <ChatReplyQuote replyTo={message.reply_to} />
          </div>
        ) : null}
        {attachments}
        {editing && onEditChange && onEditSave && onEditCancel ? (
          <MessageInlineEditor
            value={editValue}
            onChange={onEditChange}
            onSave={onEditSave}
            onCancel={onEditCancel}
            busy={editBusy}
            bubbleStyle={bubbleStyle}
          />
        ) : message.content ? (
          <div
            className="max-w-[min(420px,85%)] rounded-[14px] px-3.5 py-2.5 text-[13.5px] leading-relaxed"
            style={bubbleStyle}
          >
            <p className="whitespace-pre-wrap">{displayChatContent(message.content)}</p>
          </div>
        ) : null}
        <div
          className={`mt-1 flex items-center gap-1.5 ${alignEnd ? "flex-row-reverse" : ""}`}
        >
          <span className="text-[10.5px]" style={{ color: DASHBOARD.textFaint }}>
            {formatMessageTime(message.created_at)}
            {message.edited_at ? " · edited" : ""}
          </span>
          <div className="flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
            {secondaryActions}
            {canEdit && onEditStart && !editing ? (
              <MessageEditButton onEdit={onEditStart} />
            ) : null}
            <MessageReplyButton onReply={onReply} />
            <MessageLikeButton message={message} onChange={onLikeChange} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`group flex items-start gap-2.5 ${isGroupStart ? "mt-4 first:mt-0" : "mt-0.5"}`}
    >
      {isGroupStart ? (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-[12px] font-bold text-text-secondary">
          {(message.author.name || "?").slice(0, 1).toUpperCase()}
        </div>
      ) : (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center">
          <span className="hidden text-[10px] text-text-muted group-hover:inline">
            {formatMessageTime(message.created_at)}
          </span>
        </div>
      )}
      <div className="min-w-0 flex-1">
        {isGroupStart ? (
          <div className="flex items-center gap-2">
            <span
              className={`text-[13px] font-semibold ${
                isCoach ? "text-orange-400" : "text-text-primary"
              }`}
            >
              {mine ? "You" : message.author.name}
            </span>
            {isCoach ? (
              <span className="rounded bg-orange-400/15 px-1.5 py-px text-[9px] font-bold tracking-wider text-orange-400">
                COACH
              </span>
            ) : null}
            {nameBadges}
            <span className="text-[11px] text-text-muted">
              {formatMessageTime(message.created_at)}
              {message.edited_at ? " · edited" : ""}
            </span>
            {headerActions ? (
              <div className="relative ml-auto hidden items-center gap-1 group-hover:flex">
                {canEdit && onEditStart && !editing ? (
                  <button
                    type="button"
                    title="Edit message"
                    onClick={onEditStart}
                    className="rounded p-1 text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
                  >
                    <Pencil size={14} />
                  </button>
                ) : null}
                {headerActions}
              </div>
            ) : canEdit && onEditStart && !editing ? (
              <div className="relative ml-auto hidden group-hover:block">
                <button
                  type="button"
                  title="Edit message"
                  onClick={onEditStart}
                  className="rounded p-1 text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
                >
                  <Pencil size={14} />
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            {message.reply_to ? <ChatReplyQuote replyTo={message.reply_to} /> : null}
            {attachments}
            {editing && onEditChange && onEditSave && onEditCancel ? (
              <div className="rounded-xl border border-primary/30 bg-surface-muted/80 px-3 py-2">
                <MessageInlineEditor
                  value={editValue}
                  onChange={onEditChange}
                  onSave={onEditSave}
                  onCancel={onEditCancel}
                  busy={editBusy}
                />
              </div>
            ) : message.content ? (
              <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-text-secondary">
                {displayChatContent(message.content)}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
            {secondaryActions}
            {canEdit && onEditStart && !editing ? (
              <MessageEditButton onEdit={onEditStart} />
            ) : null}
            <MessageReplyButton onReply={onReply} />
            <MessageLikeButton message={message} onChange={onLikeChange} />
          </div>
        </div>
      </div>
    </div>
  );
}
