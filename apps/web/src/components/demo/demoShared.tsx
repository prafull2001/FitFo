"use client";

import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";

import { COLORS } from "./demoTheme";

export function coachInitials(name: string | null | undefined): string {
  // Skip connector tokens so duo names ("Jacob & Nuno") initial as JN, not J&.
  const parts = (name ?? "Coach")
    .trim()
    .split(/\s+/)
    .filter((part) => /[a-z0-9]/i.test(part));
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (parts[0]?.slice(0, 2) ?? "CO").toUpperCase();
}

export function ProgressRing({
  progress,
  color,
  size,
  stroke,
  track,
  children,
}: {
  progress: number;
  color: string;
  size: number;
  stroke: number;
  track: string;
  children?: React.ReactNode;
}) {
  const clamped = Math.max(0, Math.min(1, progress));
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const center = size / 2;

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={center} cy={center} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle
          cx={center}
          cy={center}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped)}
          transform={`rotate(-90 ${center} ${center})`}
          style={{ transition: "stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1)" }}
        />
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        {children}
      </div>
    </div>
  );
}

/**
 * Detail-screen chrome: back chevron + eyebrow + title. Every checklist
 * destination (workout, check-in, nutrition, cardio) opens inside this so the
 * way back home is always the same tap.
 */
export function ScreenHeader({
  eyebrow,
  title,
  onBack,
  action,
}: {
  eyebrow: string;
  title: string;
  onBack: () => void;
  /** Optional control pinned to the top right, e.g. an upgrade button. */
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 px-4 pb-2 pt-1">
      <button
        type="button"
        onClick={onBack}
        aria-label="Back to home"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-opacity active:opacity-80"
        style={{ background: COLORS.surfaceStrong }}
      >
        <ChevronLeft size={20} style={{ color: COLORS.textSecondary }} />
      </button>
      <div className="min-w-0 flex-1">
        <p
          className="text-[10px] font-bold uppercase tracking-[1.3px]"
          style={{ color: COLORS.primary }}
        >
          {eyebrow}
        </p>
        <h1
          className="truncate text-[21px] font-black tracking-[-0.5px]"
          style={{ color: COLORS.textPrimary }}
        >
          {title}
        </h1>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
