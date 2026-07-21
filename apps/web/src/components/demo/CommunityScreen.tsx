"use client";

import { Camera, Check, Gift, Lightbulb, Send, Trophy, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  DEMO_CHALLENGE,
  DEMO_CHANNELS,
  DEMO_CONTENT_IDEAS,
  DEMO_GIVEAWAY,
  DEMO_MESSAGES,
  type DemoChannelKey,
  type DemoChatMessage,
} from "@/lib/demoCommunity";

import { COLORS } from "./demoTheme";

/**
 * The community tab of the $30 tier: three chat channels (wins, main room,
 * form checks), the running challenge + giveaway with entry steps, and content
 * prompts. Sent messages append to local state only.
 */
export function CommunityScreen() {
  const [channel, setChannel] = useState<DemoChannelKey>("wins");
  const [messages, setMessages] = useState<Record<DemoChannelKey, DemoChatMessage[]>>(DEMO_MESSAGES);
  const [draft, setDraft] = useState("");
  const [entered, setEntered] = useState(false);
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
          Jacob &amp; Nuno&apos;s members room · 214 inside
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
          className="flex h-[300px] flex-col gap-3 overflow-y-auto px-3.5 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {messages[channel].map((message) => (
            <MessageBubble key={message.id} message={message} />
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

      {/* Challenge + giveaway */}
      <div
        className="flex flex-col gap-3 rounded-2xl p-4"
        style={{
          background: "rgba(255,111,34,0.10)",
          border: "1px solid rgba(255,111,34,0.38)",
        }}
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
              <Check size={16} strokeWidth={3} /> You&apos;re in — post your starter in Wins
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

      {/* Content ideas */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center gap-2 px-0.5">
          <Lightbulb size={16} style={{ color: COLORS.primaryBright }} />
          <h2 className="text-[15px] font-bold" style={{ color: COLORS.textPrimary }}>
            Content ideas
          </h2>
          <span className="text-[11px] font-medium" style={{ color: COLORS.textMuted }}>
            Need something to post? Steal one.
          </span>
        </div>

        {DEMO_CONTENT_IDEAS.map((idea) => (
          <div
            key={idea.title}
            className="flex items-center gap-3 rounded-[14px] p-3"
            style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-bold" style={{ color: COLORS.textPrimary }}>
                {idea.title}
              </span>
              <span
                className="block text-[12px] font-medium leading-[16px]"
                style={{ color: COLORS.textMuted }}
              >
                {idea.detail}
              </span>
            </span>
            <span
              className="shrink-0 rounded-full px-2 py-1 text-[10px] font-bold"
              style={{ background: COLORS.surfaceStrong, color: COLORS.textSecondary }}
            >
              {idea.tag}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function MessageBubble({ message }: { message: DemoChatMessage }) {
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

      {message.reactions?.length ? (
        <div className="flex gap-1 px-0.5">
          {message.reactions.map((reaction) => (
            <span
              key={reaction.emoji}
              className="rounded-full px-1.5 py-0.5 text-[10px] font-bold"
              style={{ background: COLORS.surfaceStrong, color: COLORS.textSecondary }}
            >
              {reaction.emoji} {reaction.count}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
