import type { AttentionItem, AttentionTagTone } from "./attention";
import { DASHBOARD } from "./dashboardTheme";

const TAG_TONE_COLOR: Record<AttentionTagTone, { color: string; bg: string }> = {
  accent: { color: DASHBOARD.accentSoft, bg: DASHBOARD.accentTagBg },
  yellow: { color: DASHBOARD.yellow, bg: DASHBOARD.yellowBg },
  red: { color: DASHBOARD.red, bg: DASHBOARD.redBg },
  gray: { color: DASHBOARD.gray, bg: DASHBOARD.grayBg },
};

export function AttentionRow({
  item,
  onAction,
}: {
  item: AttentionItem;
  onAction?: (item: AttentionItem) => void;
}) {
  const tone = TAG_TONE_COLOR[item.tagTone];

  return (
    <div
      className="flex items-center gap-4 px-[18px] py-[14px]"
      style={{ borderBottom: `1px solid ${DASHBOARD.borderSubtle}` }}
    >
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: tone.color }} />
      <span
        className="inline-flex h-[22px] shrink-0 items-center rounded-md px-2.5 text-[11px] font-bold tracking-[0.02em]"
        style={{ background: tone.bg, color: tone.color }}
      >
        {item.tag}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-sm font-bold" style={{ color: DASHBOARD.text }}>
            {item.name}
          </span>
          <span className="text-[13px]" style={{ color: DASHBOARD.textSecondary }}>
            {item.reason}
          </span>
        </div>
        {item.context ? (
          <p className="mt-0.5 truncate text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
            {item.context}
          </p>
        ) : null}
      </div>
      <span
        className="w-11 shrink-0 text-right text-xs"
        style={{ color: DASHBOARD.textFaint }}
      >
        {item.time}
      </span>
      <button
        type="button"
        onClick={() => onAction?.(item)}
        className="shrink-0 whitespace-nowrap rounded-lg px-3.5 py-2 text-[12.5px] font-bold"
        style={{ background: DASHBOARD.accentTagBg, color: DASHBOARD.accentSoft }}
      >
        {item.actionLabel}
      </button>
    </div>
  );
}
