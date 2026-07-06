"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Menu, X } from "lucide-react";

import { SiteFullLogo } from "@/components/site/SiteFullLogo";
import { APP_STORE_URL, PLAY_STORE_URL } from "@/lib/siteUrls";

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
  triggerLabel = "Open menu",
}: {
  links: readonly NavMenuLink[];
  showAppStore?: boolean;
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
              <SiteFullLogo className="h-8 w-auto object-contain" />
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
              <div className="mt-5 flex flex-col gap-2.5">
                <a
                  href={APP_STORE_URL}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setOpen(false)}
                  className="group inline-flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-full border border-white/25 bg-transparent px-6 text-[15px] font-medium leading-none text-white transition-colors duration-200 hover:border-white/45 hover:bg-white/5"
                >
                  <span className="inline-flex h-5 w-[15px] shrink-0 items-center justify-center">
                    <AppleLogo className="h-full w-full" />
                  </span>
                  App Store
                </a>
                <a
                  href={PLAY_STORE_URL}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setOpen(false)}
                  className="group inline-flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-full border border-white/25 bg-transparent px-6 text-[15px] font-medium leading-none text-white transition-colors duration-200 hover:border-white/45 hover:bg-white/5"
                >
                  <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">
                    <GooglePlayLogo className="h-full w-full" />
                  </span>
                  Google Play
                </a>
              </div>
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
    <svg
      aria-hidden
      viewBox="0 0 15 18"
      className={`block shrink-0 overflow-visible ${className ?? ""}`}
      fill="currentColor"
    >
      <path d="M12.5 9.5c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.7.9-.8 0-1.9-.9-3.2-.9C2.6 4 1 5 .2 6.5c-1.7 3-.4 7.4 1.2 9.8.8 1.2 1.7 2.5 3 2.4 1.2 0 1.7-.8 3.2-.8s1.9.8 3.2.8c1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8-.1 0-2.5-1-2.6-4zM10.1 2.3c.7-.8 1.1-1.9 1-3-1 0-2.1.6-2.8 1.5-.6.7-1.2 1.9-1 2.9 1.1.1 2.1-.6 2.8-1.4z" />
    </svg>
  );
}

function GooglePlayLogo({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className={`block shrink-0 overflow-visible ${className ?? ""}`}
      fill="currentColor"
    >
      <path d="M3.609 1.814L13.792 12 3.609 22.186a1.204 1.204 0 0 1-.209-.124 1.163 1.163 0 0 1-.4-.936V2.874a1.163 1.163 0 0 1 .609-1.06zM16.066 12.707l2.974 1.717-11.434 6.623 8.46-8.34zm3.237-3.824l-2.974-1.717-3.303 3.258 3.303 3.258 2.974-1.717c.548-.317.548-1.11 0-1.427zM16.066 11.293L7.606 2.953l11.434 6.623-2.974 1.717z" />
    </svg>
  );
}
