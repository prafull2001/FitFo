/** Shared window selector values for the admin data board. */

export const BOARD_ALL_TIME_DAYS = 0;

export const BOARD_WINDOW_DAYS = [7, 30, 90, 180, 365, BOARD_ALL_TIME_DAYS] as const;
export type BoardWindowDays = (typeof BOARD_WINDOW_DAYS)[number];

export function isBoardAllTime(days: number): boolean {
  return days === BOARD_ALL_TIME_DAYS;
}

/** Compact badge copy, e.g. "Trailing 30d" or "All time". */
export function formatBoardWindowBadge(days: number): string {
  if (isBoardAllTime(days)) return "All time";
  return `Trailing ${days}d`;
}

/** Sentence fragment, e.g. "the trailing 30 days" or "all time". */
export function formatBoardWindowPhrase(days: number): string {
  if (isBoardAllTime(days)) return "all time";
  return `the trailing ${days} days`;
}

/** Compare-window copy for delta badges. */
export function formatBoardWindowComparison(days: number): string {
  if (isBoardAllTime(days)) {
    return "all time vs the equal-length period before launch";
  }
  return `the trailing ${days} days vs the immediately preceding ${days}-day window`;
}
