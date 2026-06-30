"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { LogOut, Menu, X } from "lucide-react";

import { ADMIN_NAV } from "./adminNav";

function isActive(pathname: string, href: string, allHrefs: string[]): boolean {
  if (href === "/admin") return pathname === "/admin";
  if (pathname !== href && !pathname.startsWith(`${href}/`)) return false;
  const nestedMatch = allHrefs.some(
    (other) =>
      other !== href &&
      other.length > href.length &&
      other.startsWith(`${href}/`) &&
      (pathname === other || pathname.startsWith(`${other}/`)),
  );
  return !nestedMatch;
}

export function AdminSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const signOut = async () => {
    await fetch("/api/admin/logout", { method: "POST" }).catch(() => undefined);
    router.refresh();
  };

  const navHrefs = ADMIN_NAV.map((item) => item.href);
  const pageTitle =
    ADMIN_NAV.find((item) => isActive(pathname, item.href, navHrefs))?.label ??
    "Admin";

  const nav = (
    <nav className="flex flex-1 flex-col gap-1 px-3">
      {ADMIN_NAV.map((item) => {
        const active = isActive(pathname, item.href, navHrefs);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setOpen(false)}
            className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
              active
                ? "bg-primary-soft text-primary-soft-text"
                : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
            }`}
          >
            <Icon size={18} className={active ? "text-primary" : ""} />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );

  const panel = (
    <>
      <div className="flex items-center gap-2 px-5 py-5">
        <span className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
          Fitfo admin
        </span>
      </div>
      {nav}
      <div className="border-t border-border-soft p-3">
        <button
          onClick={() => void signOut()}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-text-secondary transition hover:bg-surface-muted hover:text-text-primary"
        >
          <LogOut size={18} />
          Sign out
        </button>
      </div>
    </>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-border-soft bg-surface md:flex">
        {panel}
      </aside>

      {/* Mobile top bar */}
      <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-border-soft bg-bg/80 px-4 py-3 backdrop-blur md:hidden">
        <button
          onClick={() => setOpen(true)}
          aria-label="Open admin menu"
          className="rounded-md p-1.5 text-text-secondary hover:text-text-primary"
        >
          <Menu size={20} />
        </button>
        <span className="font-display text-lg font-bold text-text-primary">
          {pageTitle}
        </span>
      </div>

      {/* Mobile drawer */}
      {open ? (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <aside className="relative flex h-full w-64 flex-col border-r border-border-soft bg-surface">
            <button
              onClick={() => setOpen(false)}
              aria-label="Close menu"
              className="absolute right-3 top-4 rounded-md p-1 text-text-muted hover:text-text-primary"
            >
              <X size={18} />
            </button>
            {panel}
          </aside>
        </div>
      ) : null}
    </>
  );
}
