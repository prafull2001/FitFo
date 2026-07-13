"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink, Link2, TrendingUp } from "lucide-react";
import Link from "next/link";

import { SITE_URL } from "@/lib/siteUrls";

/** Display host without protocol/www for a cleaner "put this in your bio" link. */
function prettyHost(): string {
  return SITE_URL.replace(/^https?:\/\//, "").replace(/^www\./, "");
}

/**
 * "Your coaching link" card for the coach Profile screen. Shows the public
 * storefront URL (fitfo.app/<handle>) with copy-to-clipboard + open, so coaches
 * can drop it straight into their link-in-bio.
 */
export function CoachShareLink({
  handle,
  onOpenReferrals,
}: {
  handle: string;
  onOpenReferrals?: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const clean = handle.trim().replace(/^@/, "");
  const fullUrl = `${SITE_URL.replace(/\/$/, "")}/${clean}`;
  const display = `${prettyHost()}/${clean}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked (insecure context / permissions) — select fallback.
      window.prompt("Copy your link:", fullUrl);
    }
  };

  if (!clean) {
    return (
    <section className="rounded-xl border border-border-soft bg-surface p-5">
      <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
        <Link2 size={16} className="text-primary" />
        Your coaching link
      </div>
      <p className="mt-2 text-sm text-text-muted">
          Set a handle below and save to get your shareable link
          (e.g. <span className="text-text-secondary">{prettyHost()}/your-handle</span>).
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-border-soft bg-surface p-5">
      <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
        <Link2 size={16} className="text-primary" />
        Your coaching link
      </div>
      <p className="mt-1 text-sm text-text-muted">
        Put this in your bio. Followers buy here, then train with you in the FitFo app.
      </p>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center rounded-xl border border-border-soft bg-surface-muted px-4 py-3">
          <span className="truncate text-text-primary">{display}</span>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={copy}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-black transition hover:bg-primary-bright"
          >
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? "Copied" : "Copy link"}
          </button>
          <a
            href={fullUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-border-soft px-4 text-sm font-medium text-text-secondary transition hover:text-text-primary"
            aria-label="Open your coaching page"
          >
            <ExternalLink size={16} />
            <span className="hidden sm:inline">Open</span>
          </a>
        </div>
      </div>

      {onOpenReferrals ? (
        <button
          type="button"
          onClick={onOpenReferrals}
          className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-primary transition hover:text-primary-bright"
        >
          <TrendingUp size={15} />
          Open Referrals — track your 70% earnings per post
        </button>
      ) : (
        <Link
          href="/coaching/referrals"
          className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-primary transition hover:text-primary-bright"
        >
          <TrendingUp size={15} />
          Create per-post links and track your 70% earnings
        </Link>
      )}
    </section>
  );
}
