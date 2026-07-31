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
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Extra content under the title (nav links, meta, etc.). */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={`flex flex-wrap items-center justify-between gap-3 border-b border-border-soft pb-8 ${className ?? ""}`}
    >
      <div className="min-w-0 flex-1">
        <h1 className={ADMIN_PAGE_TITLE_CLASS}>{title}</h1>
        {description ? (
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary">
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
