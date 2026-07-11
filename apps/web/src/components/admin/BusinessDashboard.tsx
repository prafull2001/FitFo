"use client";

import type { ReactNode } from "react";

const SECTIONS = [
  { id: "business-overview", label: "Overview" },
  { id: "business-creators", label: "Creators" },
  { id: "business-transactions", label: "Transactions" },
  { id: "business-failed-payments", label: "Failed payments" },
  { id: "business-leads", label: "Leads" },
  { id: "business-costs", label: "Costs" },
] as const;

export function BusinessSectionNav() {
  return (
    <nav className="sticky top-0 z-20 -mx-1 mb-6 flex gap-1 overflow-x-auto border-b border-border bg-background/95 px-1 pb-px backdrop-blur-sm">
      {SECTIONS.map((section) => (
        <a
          key={section.id}
          href={`#${section.id}`}
          className="shrink-0 border-b-2 border-transparent px-3 py-2.5 text-sm text-text-muted transition hover:text-text-primary focus-visible:border-text-secondary focus-visible:text-text-primary"
        >
          {section.label}
        </a>
      ))}
    </nav>
  );
}

export function MetricGroup({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="border-t border-border-soft pt-6 first:border-t-0 first:pt-0">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium text-text-primary">{title}</h2>
        {hint ? <p className="text-xs text-text-muted">{hint}</p> : null}
      </div>
      <div className="grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
        {children}
      </div>
    </div>
  );
}

export function MetricStat({
  label,
  value,
  sub,
}: {
  label: string;
  value: ReactNode;
  sub?: string;
}) {
  return (
    <div className="bg-surface px-4 py-4">
      <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight text-text-primary">
        {value}
      </p>
      {sub ? <p className="mt-1 text-xs leading-relaxed text-text-muted">{sub}</p> : null}
    </div>
  );
}

export function OverviewPanel({ children }: { children: ReactNode }) {
  return (
    <section
      id="business-overview"
      className="scroll-mt-24 space-y-8 rounded-2xl border border-border bg-surface/40 p-5 sm:p-6"
    >
      {children}
    </section>
  );
}

export function SectionShell({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className="scroll-mt-24 mt-10 overflow-hidden rounded-2xl border border-border bg-surface/40"
    >
      <div className="border-b border-border-soft px-5 py-4">
        <h2 className="text-base font-semibold text-text-primary">{title}</h2>
        {description ? (
          <p className="mt-0.5 text-xs text-text-muted">{description}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function pillClass(active: boolean): string {
  return active
    ? "border-border bg-surface-raised text-text-primary"
    : "border-border-soft bg-transparent text-text-muted hover:border-border hover:text-text-secondary";
}

export function stageBadgeClass(): string {
  return "inline-flex whitespace-nowrap rounded-md border border-border-soft px-2 py-0.5 text-[11px] font-medium leading-none text-text-secondary";
}
