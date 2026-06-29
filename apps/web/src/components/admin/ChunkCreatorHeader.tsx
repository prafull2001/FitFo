import Link from "next/link";

import {
  applyCreatorAvatarFallback,
  CREATOR_AVATAR_FALLBACK,
} from "@/components/admin/creatorAvatarFallback";
import type { ChunkCreatorInfo } from "@/lib/corpus";

const TEAM_AVATAR_BY_HANDLE: Record<string, string> = {
  jacoboestreichercoaching: "/assets/team/jacob1.jpeg",
  jesse_wilson7: "/assets/team/jesse.jpg",
  nirvdoesfitness: "/assets/team/nirv.png",
  justinpf951: "/assets/team/justin.jpg",
  surajravuri: "/assets/team/suraj.jpg",
  nunoliftz: "/assets/team/nuno1.jpeg",
};

function avatarSrc(creator: ChunkCreatorInfo): string {
  const url = creator.avatar_url?.trim();
  if (url?.startsWith("http://") || url?.startsWith("https://")) return url;
  if (url) return url;
  const handle = creator.handle?.toLowerCase();
  if (handle && TEAM_AVATAR_BY_HANDLE[handle]) return TEAM_AVATAR_BY_HANDLE[handle];
  return CREATOR_AVATAR_FALLBACK;
}

function displayLabel(creator: ChunkCreatorInfo): string {
  return (
    creator.coach_name?.trim() ||
    creator.display_name?.trim() ||
    (creator.handle ? `@${creator.handle}` : "Unknown coach")
  );
}

export function ChunkCreatorHeader({
  creator,
  platform,
}: {
  creator: ChunkCreatorInfo;
  platform?: string;
}) {
  const handle = creator.handle ? `@${creator.handle}` : null;
  const platformLabel =
    platform === "instagram" ? "Instagram" : platform === "tiktok" ? "TikTok" : null;

  return (
    <div className="mb-4 flex items-center gap-3 border-b border-border pb-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={avatarSrc(creator)}
        alt=""
        className="h-11 w-11 shrink-0 rounded-full bg-surface-muted object-cover"
        onError={(e) => applyCreatorAvatarFallback(e.currentTarget)}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-text-primary">
          {displayLabel(creator)}
        </p>
        <p className="truncate text-xs text-text-muted">
          {[handle, platformLabel].filter(Boolean).join(" · ") || "Coach-linked creator"}
        </p>
      </div>
      {creator.id ? (
        <Link
          href={`/admin/creators/${creator.id}/data-pipeline`}
          className="shrink-0 text-xs text-text-muted underline-offset-2 hover:text-text-primary hover:underline"
        >
          Creator →
        </Link>
      ) : null}
    </div>
  );
}
