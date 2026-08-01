import type { ReactNode } from "react";

/** Shared page title styling — matches /admin/users. */
export const ADMIN_PAGE_TITLE_CLASS =
  "font-display text-3xl font-bold text-text-primary sm:text-4xl";

export const ADMIN_PAGE_MAIN_CLASS =
  "mx-auto max-w-[1600px] px-4 py-10 sm:px-6 lg:px-10";

export const ADMIN_PAGE_MAIN_WIDE_CLASS =
  "mx-auto max-w-[1800px] px-4 py-10 sm:px-6 lg:px-10";

export function AdminPageHeader({
  title,
  description,
  actions,
  children,
  className,
  compact = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Extra content under the title (nav links, meta, etc.). */
  children?: ReactNode;
  className?: string;
  /**
   * Put the description beside the title instead of under it, and halve the
   * padding. For pages whose value is the data itself: on the data board the
   * standard header pushed the first number ~590px down a 1150px viewport, so
   * more than half the opening screen was chrome.
   */
  compact?: boolean;
}) {
  return (
    <header
      className={`flex flex-wrap items-center justify-between gap-3 border-b border-border-soft ${
        compact ? "pb-4" : "pb-8"
      } ${className ?? ""}`}
    >
      <div
        className={`min-w-0 flex-1 ${compact ? "flex flex-wrap items-baseline gap-x-4 gap-y-1" : ""}`}
      >
        <h1
          className={
            compact
              ? "font-display text-2xl font-bold text-text-primary"
              : ADMIN_PAGE_TITLE_CLASS
          }
        >
          {title}
        </h1>
        {description ? (
          <p
            className={
              compact
                ? "min-w-0 flex-1 text-sm leading-relaxed text-text-muted"
                : "mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary"
            }
          >
            {description}
          </p>
        ) : null}
        {children}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </header>
  );
}
