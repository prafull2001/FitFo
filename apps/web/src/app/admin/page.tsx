import Link from "next/link";
import { ChevronRight } from "lucide-react";

import {
  ADMIN_NAV,
  ADMIN_NAV_CATEGORIES,
  type AdminNavItem,
} from "@/components/admin/adminNav";
import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";

function groupByCategory(items: AdminNavItem[]) {
  return ADMIN_NAV_CATEGORIES.map((category) => ({
    category,
    items: items.filter((item) => item.category === category),
  })).filter((group) => group.items.length > 0);
}

export default function AdminHomePage() {
  const groups = groupByCategory(ADMIN_NAV);

  return (
    <div className={`${ADMIN_PAGE_MAIN_CLASS} max-w-3xl`}>
      <AdminPageHeader
        title="Admin tools"
        description="Pick a tool to get started."
        className="border-b-0 pb-4"
      />

      <div className="space-y-8">
        {groups.map(({ category, items }) => (
          <section key={category}>
            <h2 className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-text-muted">
              {category}
            </h2>
            <div className="overflow-hidden rounded-xl border border-border-soft bg-surface">
              {items.map((item, index) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`group flex items-center gap-3.5 px-4 py-3 transition hover:bg-surface-muted ${
                      index > 0 ? "border-t border-border-soft" : ""
                    }`}
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
                      <Icon size={17} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-text-primary">
                        {item.label}
                      </p>
                      <p className="truncate text-xs text-text-secondary">
                        {item.description}
                      </p>
                    </div>
                    <ChevronRight
                      size={16}
                      className="shrink-0 text-text-muted transition group-hover:translate-x-0.5 group-hover:text-primary"
                    />
                  </Link>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
