import { ExternalLink } from "lucide-react";

import {
  AdminPageHeader,
  ADMIN_PAGE_MAIN_WIDE_CLASS,
} from "@/components/admin/AdminPageHeader";

/**
 * Fitfo OS — the company operating-system map + execution board.
 *
 * This lives as its own deployed app (fitfo-os-site.vercel.app, backed by a
 * dedicated Supabase project). We embed it here so it's reachable as an admin
 * tab without duplicating its ~1.2k lines of CRUD or its separate auth. The
 * embed keeps the OS tracker as the single source of truth; "Open full screen"
 * is the fallback if a browser blocks third-party storage inside the iframe.
 */
const OS_URL = "https://fitfo-os-site.vercel.app";

export default function AdminSystemsPage() {
  return (
    <main className={`${ADMIN_PAGE_MAIN_WIDE_CLASS} flex min-h-dvh flex-col`}>
      <AdminPageHeader
        title="Systems"
        description="The Fitfo operating-system map and execution board — 13 systems, current haves vs. needs, a claimable task board, maturity tiers, and a bug/idea intake. A live workspace synced across the whole team."
        actions={
          <a
            href={OS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-border-soft bg-surface px-4 text-sm font-medium text-text-primary transition hover:border-primary/40"
          >
            Open full screen
            <ExternalLink size={16} />
          </a>
        }
      />

      {/*
        Explicit height is required: iframes ignore percentage height when the
        parent only has min-height, which collapsed the embed to ~150px and hid
        the login form / map under an empty dark panel.
      */}
      <div className="relative mt-8 h-[min(78dvh,920px)] min-h-[560px] flex-1 overflow-hidden rounded-xl border border-border-soft bg-surface">
        <iframe
          src={OS_URL}
          title="Fitfo OS — operating-system map and execution board"
          className="absolute inset-0 h-full w-full border-0"
          allow="clipboard-read; clipboard-write"
          referrerPolicy="no-referrer-when-downgrade"
        />
      </div>

      <p className="mt-3 text-xs text-text-muted">
        First time here? Inside the embed, create an account with the team
        access key (ask the owner), then log in — sessions last 60 days. If the
        board doesn&apos;t load in the frame, use &ldquo;Open full screen&rdquo;.
      </p>
    </main>
  );
}
