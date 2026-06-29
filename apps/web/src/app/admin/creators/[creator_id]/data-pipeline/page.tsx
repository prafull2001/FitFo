"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { CreatorWorkspacePanel } from "@/components/admin/CreatorWorkspacePanel";
import { Creator, LibraryApiError, listCreators } from "@/lib/library";

const ADMIN_ENABLED =
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "1" ||
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "true";

function handleFromSocialUrl(url?: string | null): string {
  if (!url?.trim()) return "";
  const trimmed = url.trim();
  const at = trimmed.match(/@([A-Za-z0-9._]+)/);
  if (at) return at[1].toLowerCase();
  return trimmed.replace(/\/+$/, "").split("/").pop()?.replace(/^@/, "").toLowerCase() ?? "";
}

export default function DataPipelinePage() {
  const params = useParams<{ creator_id: string }>();
  const creatorId = params?.creator_id;

  const [creator, setCreator] = useState<Creator | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!creatorId) return;
    setLoading(true);
    setError(null);
    try {
      const creatorsResult = await listCreators();
      setCreator(creatorsResult.items.find((c) => c.id === creatorId) ?? null);
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  }, [creatorId]);

  useEffect(() => {
    if (!ADMIN_ENABLED) return;
    void refresh();
  }, [refresh]);

  if (!ADMIN_ENABLED) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="font-display text-3xl font-bold">Admin disabled</h1>
        <p className="mt-4 text-text-secondary">
          Set{" "}
          <code className="rounded bg-surface-muted px-1">
            NEXT_PUBLIC_CORPUS_ADMIN_ENABLED=1
          </code>{" "}
          to enable this page.
        </p>
      </main>
    );
  }

  const tiktokHandle =
    handleFromSocialUrl(creator?.social_links?.tiktok) || creator?.handle || "";
  const instagramHandle = handleFromSocialUrl(creator?.social_links?.instagram) ?? "";

  return (
    <main className="mx-auto min-h-screen w-full max-w-[1600px] px-4 py-10 sm:px-6 lg:px-10">
      {loading && !creator ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : null}

      {error ? (
        <div className="mb-4 rounded-lg border border-red-700/60 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      {creator ? (
        <CreatorWorkspacePanel
          creator={creator}
          tiktokHandle={tiktokHandle}
          instagramHandle={instagramHandle}
          onUpdated={() => void refresh()}
        />
      ) : !loading ? (
        <p className="text-text-secondary">Creator not found.</p>
      ) : null}
    </main>
  );
}
