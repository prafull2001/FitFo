"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Menu, X } from "lucide-react";

import { APP_STORE_URL, SITE_LOGO_SRC } from "@/lib/siteUrls";

export interface NavMenuLink {
  label: string;
  href: string;
  /** Open in a new tab (for off-site links). */
  external?: boolean;
}

/**
 * 3-line menu button that opens the site nav in a modal. Reused across the
 * marketing landing and coach storefront pages — pass the links per page.
 */
export function NavMenu({
  links,
  showAppStore = true,
  brand = "Fitfo",
  triggerLabel = "Open menu",
}: {
  links: readonly NavMenuLink[];
  showAppStore?: boolean;
  brand?: string;
  triggerLabel?: string;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={triggerLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="group inline-flex shrink-0 items-center justify-center p-1 text-white/85 transition-all duration-200 hover:scale-110 hover:text-white active:scale-95"
      >
        <Menu className="h-6 w-6" strokeWidth={2} />
      </button>

      {open && typeof document !== "undefined"
        ? createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Site menu"
          className="fixed inset-0 z-100 flex items-start justify-center px-4 pt-24 sm:pt-28"
        >
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setOpen(false)}
            className="absolute inset-0 cursor-default bg-black/70 backdrop-blur-md"
          />

          <div className="animate-blur-fade-up glass-card relative w-full max-w-sm rounded-3xl p-6 sm:p-7">
            <div className="flex items-center justify-between">
              <span className="logo-mark-wrap flex items-center gap-2.5">
                <Image
                  src={SITE_LOGO_SRC}
                  alt=""
                  width={64}
                  height={64}
                  className="h-8 w-8 object-contain"
                />
                <span
                  className="text-sm font-bold tracking-[-0.01em] text-white"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {brand}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close menu"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white/70 transition hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" strokeWidth={2.2} />
              </button>
            </div>

            <nav className="mt-6 flex flex-col">
              {links.map((item) =>
                item.external ? (
                  <a
                    key={item.href}
                    href={item.href}
                    target="_blank"
                    rel="noreferrer noopener"
                    onClick={() => setOpen(false)}
                    className="flex items-center justify-between rounded-xl px-3 py-3 text-[15px] font-medium text-white/80 transition hover:bg-white/5 hover:text-white"
                  >
                    {item.label}
                    <ArrowRight className="h-4 w-4 text-white/35" strokeWidth={2} />
                  </a>
                ) : (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setOpen(false)}
                    className="flex items-center justify-between rounded-xl px-3 py-3 text-[15px] font-medium text-white/80 transition hover:bg-white/5 hover:text-white"
                  >
                    {item.label}
                    <ArrowRight className="h-4 w-4 text-white/35" strokeWidth={2} />
                  </Link>
                ),
              )}
            </nav>

            {showAppStore ? (
              <a
                href={APP_STORE_URL}
                target="_blank"
                rel="noreferrer"
                onClick={() => setOpen(false)}
                className="group mt-5 inline-flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-full border border-white/25 bg-transparent px-6 text-[15px] font-medium text-white transition-colors duration-200 hover:border-white/45 hover:bg-white/5"
              >
                <AppleLogo className="h-[18px] w-[18px] shrink-0" />
                Join Fitfo · App&nbsp;Store
              </a>
            ) : null}
          </div>
        </div>,
            document.body,
          )
        : null}
    </>
  );
}

function AppleLogo({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 384 512" className={className} fill="currentColor">
      <path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z" />
    </svg>
  );
}
