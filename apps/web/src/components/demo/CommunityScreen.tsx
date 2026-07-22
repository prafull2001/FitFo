"use client";

import { Camera, Check, ChevronUp, Gift, Plus, Send, Trophy, Video } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  DEMO_CHALLENGE,
  DEMO_CHANNELS,
  DEMO_GIVEAWAY,
  DEMO_MESSAGES,
  DEMO_VIDEO_REQUESTS,
  REACTION_SET,
  type DemoChannelKey,
  type DemoChatMessage,
  type DemoVideoRequest,
} from "@/lib/demoCommunity";

import { COLORS } from "./demoTheme";

/**
 * The community tab: three chat channels (wins, main room, form checks) with
 * the team reaction set on every message, and the member-driven video-request
 * board (sorted by upvotes). All state is local to the browser.
 */
/**
 * One section is parked until the real prizes exist. It is held behind this
 * flag rather than deleted; flip it to true when the prizes land.
 */
const CHALLENGES_ENABLED = false;
/* Parked with the challenges: the chats carry the tab as plain conversation
   for now. Code stays so it can come back with real content. */
const VIDEO_BOARD_ENABLED = false;

export function CommunityScreen() {
  const [channel, setChannel] = useState<DemoChannelKey>("wins");
  const [messages, setMessages] = useState<Record<DemoChannelKey, DemoChatMessage[]>>(DEMO_MESSAGES);
  const [draft, setDraft] = useState("");
  const [entered, setEntered] = useState(false);
  // messageId -> set of emojis I reacted with; drives pill highlight + toggling.
  const [myReactions, setMyReactions] = useState<Record<string, string[]>>({});
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const send = () => {
    const text = draft.trim();
    if (!text) return;
    setMessages((prev) => ({
      ...prev,
      [channel]: [
        ...prev[channel],
        { id: `you-${prev[channel].length}`, author: "You", role: "you", time: "Now", text },
      ],
    }));
    setDraft("");
  };

  const toggleReaction = (messageId: string, emoji: string) => {
    const mine = myReactions[messageId] ?? [];
    const has = mine.includes(emoji);
    setMyReactions((prev) => ({
      ...prev,
      [messageId]: has ? mine.filter((e) => e !== emoji) : [...mine, emoji],
    }));
    setMessages((prev) => ({
      ...prev,
      [channel]: prev[channel].map((message) => {
        if (message.id !== messageId) return message;
        const reactions = [...(message.reactions ?? [])];
        const i = reactions.findIndex((r) => r.emoji === emoji);
        if (i >= 0) {
          const count = reactions[i].count + (has ? -1 : 1);
          if (count <= 0) reactions.splice(i, 1);
          else reactions[i] = { ...reactions[i], count };
        } else if (!has) {
          reactions.push({ emoji, count: 1 });
        }
        return { ...message, reactions };
      }),
    }));
    setPickerFor(null);
  };

  // Keep the newest message visible when one arrives or the channel flips.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, channel]);

  const active = DEMO_CHANNELS.find((c) => c.key === channel);

  return (
    <div className="flex flex-col gap-3 px-4 pb-6 pt-1">
      <div className="pt-0.5">
        <h1
          className="text-[24px] font-bold leading-[30px] tracking-[-0.6px]"
          style={{ color: COLORS.textPrimary }}
        >
          Community
        </h1>
        <p className="mt-0.5 text-[13px] font-medium" style={{ color: COLORS.textMuted }}>
          Jacob &amp; Nuno&apos;s members room
        </p>
      </div>

      {/* Channel switcher */}
      <div className="flex gap-2">
        {DEMO_CHANNELS.map(({ key, label }) => {
          const isActive = key === channel;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setChannel(key)}
              className="flex-1 rounded-xl py-2 text-[12px] font-bold transition-colors"
              style={{
                background: isActive ? "rgba(255,111,34,0.16)" : COLORS.surface,
                border: `1px solid ${isActive ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
                color: isActive ? COLORS.primaryBright : COLORS.textSecondary,
              }}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Chat */}
      <div
        className="flex flex-col overflow-hidden rounded-2xl"
        style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
      >
        <div
          className="flex items-center justify-between px-3.5 py-2.5"
          style={{ borderBottom: `1px solid ${COLORS.borderSoft}` }}
        >
          <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
            #{active?.label.toLowerCase().replace(" ", "-")}
          </span>
          <span className="text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
            {active?.hint}
          </span>
        </div>

        <div
          ref={scrollRef}
          className="flex h-[360px] flex-col gap-3 overflow-y-auto px-3.5 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {messages[channel].map((message) => (
            <MessageBubble
              key={message.id}
              message={message}
              mine={myReactions[message.id] ?? []}
              pickerOpen={pickerFor === message.id}
              onTogglePicker={() =>
                setPickerFor((cur) => (cur === message.id ? null : message.id))
              }
              onReact={(emoji) => toggleReaction(message.id, emoji)}
            />
          ))}
        </div>

        <div
          className="flex items-center gap-2 px-3 py-2.5"
          style={{ borderTop: `1px solid ${COLORS.borderSoft}` }}
        >
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") send();
            }}
            placeholder={`Message #${active?.label.toLowerCase() ?? ""}`}
            className="min-w-0 flex-1 rounded-xl px-3 py-2 text-[13px] font-medium outline-none"
            style={{
              background: COLORS.surfaceMuted,
              color: COLORS.textPrimary,
              border: `1px solid ${COLORS.borderSoft}`,
            }}
          />
          <button
            type="button"
            onClick={send}
            aria-label="Send message"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-opacity active:opacity-85"
            style={{ background: COLORS.primary }}
          >
            <Send size={16} style={{ color: "#1A0A02" }} />
          </button>
        </div>
      </div>

      {/* Parked behind CHALLENGES_ENABLED until the real prizes exist. */}
      {CHALLENGES_ENABLED ? (
      <div
        className="flex flex-col gap-3 rounded-2xl p-4"
        style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
      >
        <div className="flex items-center gap-2.5">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]"
            style={{ background: "rgba(255,111,34,0.2)" }}
          >
            <Trophy size={18} style={{ color: COLORS.primaryBright }} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
              {DEMO_CHALLENGE.name}
            </p>
            <p className="text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
              {DEMO_CHALLENGE.window}
            </p>
          </div>
        </div>

        <p className="text-[13px] font-medium leading-[18px]" style={{ color: COLORS.textSecondary }}>
          {DEMO_CHALLENGE.blurb}
        </p>

        <div
          className="rounded-xl px-3 py-2 text-[12px] font-bold"
          style={{ background: "rgba(255,111,34,0.16)", color: COLORS.primaryBright }}
        >
          Prize: {DEMO_CHALLENGE.prize}
        </div>

        <div className="flex flex-col gap-1.5">
          <p
            className="text-[11px] font-bold uppercase tracking-[1.1px]"
            style={{ color: COLORS.textMuted }}
          >
            How to enter
          </p>
          {DEMO_CHALLENGE.steps.map((step, i) => (
            <div key={step} className="flex items-start gap-2">
              <span
                className="mt-px flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[10px] font-black"
                style={{ background: COLORS.surfaceStrong, color: COLORS.primaryBright }}
              >
                {i + 1}
              </span>
              <span className="text-[13px] font-medium leading-[18px]" style={{ color: COLORS.textSecondary }}>
                {step}
              </span>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setEntered(true)}
          className="flex items-center justify-center gap-2 rounded-xl py-3 text-[14px] font-bold transition-opacity active:opacity-90"
          style={{
            background: entered ? COLORS.successSoft : COLORS.primary,
            color: entered ? COLORS.success : "#1A0A02",
            border: entered ? "1px solid rgba(49,196,141,0.4)" : "1px solid transparent",
          }}
        >
          {entered ? (
            <>
              <Check size={16} strokeWidth={3} /> You&apos;re in. Post your starter in Wins
            </>
          ) : (
            "Enter the challenge"
          )}
        </button>

        <div
          className="flex items-center gap-2.5 rounded-xl px-3 py-2.5"
          style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
        >
          <Gift size={16} style={{ color: COLORS.primaryBright }} className="shrink-0" />
          <p className="text-[12px] font-medium leading-[16px]" style={{ color: COLORS.textSecondary }}>
            <span className="font-bold" style={{ color: COLORS.textPrimary }}>
              {DEMO_GIVEAWAY.name} ({DEMO_GIVEAWAY.prize}).
            </span>{" "}
            {DEMO_GIVEAWAY.detail}
          </p>
        </div>
      </div>
      ) : null}

      {VIDEO_BOARD_ENABLED ? <VideoRequestBoard /> : null}
    </div>
  );
}

/**
 * "What should we film next?" Members post requests, everyone upvotes, and
 * the list always renders highest-voted first.
 */
function VideoRequestBoard() {
  const [requests, setRequests] = useState<DemoVideoRequest[]>(DEMO_VIDEO_REQUESTS);
  const [myVotes, setMyVotes] = useState<string[]>([]);
  const [draft, setDraft] = useState("");

  const sorted = useMemo(
    () => [...requests].sort((a, b) => b.votes - a.votes),
    [requests],
  );

  const toggleVote = (id: string) => {
    const has = myVotes.includes(id);
    setMyVotes((prev) => (has ? prev.filter((v) => v !== id) : [...prev, id]));
    setRequests((prev) =>
      prev.map((r) => (r.id === id ? { ...r, votes: r.votes + (has ? -1 : 1) } : r)),
    );
  };

  const post = () => {
    const text = draft.trim();
    if (!text) return;
    const id = `you-${requests.length}`;
    setRequests((prev) => [...prev, { id, text, author: "You", votes: 1 }]);
    setMyVotes((prev) => [...prev, id]);
    setDraft("");
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2 px-0.5">
        <Video size={16} style={{ color: COLORS.primaryBright }} />
        <h2 className="text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
          Video requests
        </h2>
        <span className="text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
          What should we film next?
        </span>
      </div>

      <div className="flex items-center gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") post();
          }}
          placeholder="I want a video on…"
          className="min-w-0 flex-1 rounded-xl px-3 py-2.5 text-[13px] font-medium outline-none"
          style={{
            background: COLORS.surface,
            color: COLORS.textPrimary,
            border: `1px solid ${COLORS.borderSoft}`,
          }}
        />
        <button
          type="button"
          onClick={post}
          aria-label="Post video request"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-opacity active:opacity-85"
          style={{ background: COLORS.primary }}
        >
          <Plus size={17} strokeWidth={2.5} style={{ color: "#1A0A02" }} />
        </button>
      </div>

      {sorted.map((request, i) => {
        const voted = myVotes.includes(request.id);
        return (
          <div
            key={request.id}
            className="flex items-center gap-3 rounded-[14px] p-3"
            style={{
              background: COLORS.surface,
              border: `1px solid ${i === 0 ? "rgba(255,111,34,0.4)" : COLORS.borderSoft}`,
            }}
          >
            <button
              type="button"
              onClick={() => toggleVote(request.id)}
              aria-label={voted ? "Remove upvote" : "Upvote"}
              className="flex w-10 shrink-0 flex-col items-center rounded-xl py-1.5 transition-colors"
              style={{
                background: voted ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
                border: `1px solid ${voted ? "rgba(255,111,34,0.5)" : "transparent"}`,
              }}
            >
              <ChevronUp
                size={16}
                strokeWidth={3}
                style={{ color: voted ? COLORS.primaryBright : COLORS.textMuted }}
              />
              <span
                className="text-[12px] font-black tabular-nums"
                style={{ color: voted ? COLORS.primaryBright : COLORS.textSecondary }}
              >
                {request.votes}
              </span>
            </button>
            <span className="min-w-0 flex-1">
              <span
                className="block text-[13px] font-bold leading-[18px]"
                style={{ color: COLORS.textPrimary }}
              >
                {request.text}
              </span>
              <span className="block text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
                {i === 0 ? "Top request · " : ""}
                {request.author}
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function MessageBubble({
  message,
  mine,
  pickerOpen,
  onTogglePicker,
  onReact,
}: {
  message: DemoChatMessage;
  mine: string[];
  pickerOpen: boolean;
  onTogglePicker: () => void;
  onReact: (emoji: string) => void;
}) {
  const isYou = message.role === "you";
  const isCoach = message.role === "coach";

  return (
    <div className={`flex flex-col gap-1 ${isYou ? "items-end" : "items-start"}`}>
      {!isYou ? (
        <div className="flex items-center gap-1.5 px-0.5">
          <span
            className="text-[11px] font-bold"
            style={{ color: isCoach ? COLORS.primaryBright : COLORS.textSecondary }}
          >
            {message.author}
          </span>
          {isCoach ? (
            <span
              className="rounded-full px-1.5 py-px text-[9px] font-black uppercase tracking-wide"
              style={{ background: "rgba(255,111,34,0.16)", color: COLORS.primaryBright }}
            >
              Coach
            </span>
          ) : null}
          <span className="text-[10px] font-medium" style={{ color: COLORS.textMuted }}>
            {message.time}
          </span>
        </div>
      ) : null}

      <div
        className="max-w-[85%] rounded-2xl px-3 py-2"
        style={{
          background: isYou
            ? COLORS.primary
            : isCoach
              ? "rgba(255,111,34,0.10)"
              : COLORS.surfaceMuted,
          border: isCoach ? "1px solid rgba(255,111,34,0.3)" : "1px solid transparent",
        }}
      >
        {message.attachment ? (
          <div
            className="mb-1.5 flex h-[72px] w-[160px] items-center justify-center gap-1.5 rounded-lg"
            style={{ background: "rgba(0,0,0,0.35)" }}
          >
            {message.attachment === "video" ? (
              <Video size={16} style={{ color: COLORS.textSecondary }} />
            ) : (
              <Camera size={16} style={{ color: COLORS.textSecondary }} />
            )}
            <span className="text-[10px] font-bold" style={{ color: COLORS.textSecondary }}>
              {message.attachment === "video" ? "Video" : "Photo"}
            </span>
          </div>
        ) : null}
        <p
          className="text-[13px] font-medium leading-[18px]"
          style={{ color: isYou ? "#1A0A02" : COLORS.textPrimary }}
        >
          {message.text}
        </p>
      </div>

      {/* Reactions: tap an existing pill to join it, or + for the team set. */}
      <div className="flex flex-wrap items-center gap-1 px-0.5">
        {(message.reactions ?? []).map((reaction) => {
          const isMine = mine.includes(reaction.emoji);
          return (
            <button
              key={reaction.emoji}
              type="button"
              onClick={() => onReact(reaction.emoji)}
              className="rounded-full px-1.5 py-0.5 text-[10px] font-bold transition-colors"
              style={{
                background: isMine ? "rgba(255,111,34,0.2)" : COLORS.surfaceStrong,
                border: `1px solid ${isMine ? "rgba(255,111,34,0.55)" : "transparent"}`,
                color: isMine ? COLORS.primaryBright : COLORS.textSecondary,
              }}
            >
              {reaction.emoji} {reaction.count}
            </button>
          );
        })}
        {pickerOpen ? (
          REACTION_SET.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => onReact(emoji)}
              className="rounded-full px-1.5 py-0.5 text-[12px] transition-opacity active:opacity-80"
              style={{ background: COLORS.surfaceStrong }}
            >
              {emoji}
            </button>
          ))
        ) : (
          <button
            type="button"
            onClick={onTogglePicker}
            aria-label="Add reaction"
            className="rounded-full px-2 py-0.5 text-[10px] font-black transition-opacity active:opacity-80"
            style={{ background: COLORS.surfaceStrong, color: COLORS.textMuted }}
          >
            +
          </button>
        )}
      </div>
    </div>
  );
}
