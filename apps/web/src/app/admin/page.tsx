import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { ADMIN_NAV } from "@/components/admin/adminNav";
import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";

export default function AdminHomePage() {
  // Everything except the Overview entry itself.
  const tools = ADMIN_NAV.filter((item) => item.href !== "/admin");

  return (
    <div className={`${ADMIN_PAGE_MAIN_CLASS} max-w-5xl`}>
      <AdminPageHeader
        title="Admin tools"
        description="Everything you need to run Fitfo. Pick a tool below or use the sidebar."
      />

      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tools.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className="group flex flex-col rounded-2xl border border-border-soft bg-surface p-5 transition hover:border-primary/40 hover:bg-surface-muted"
            >
              <div className="flex items-center justify-between">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary-soft text-primary-soft-text">
                  <Icon size={20} className="text-primary" />
                </div>
                <ChevronRight
                  size={18}
                  className="text-text-muted transition group-hover:translate-x-0.5 group-hover:text-primary"
                />
              </div>
              <h2 className="mt-4 text-base font-bold text-text-primary">
                {item.label}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-text-secondary">
                {item.description}
              </p>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
