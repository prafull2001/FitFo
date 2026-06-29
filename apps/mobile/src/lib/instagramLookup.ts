export type InstagramLookupStatus = "valid" | "invalid" | "unavailable";

export type InstagramProfileStatus = "none" | "valid" | "invalid" | "unavailable";

export interface InstagramLookupResponse {
  status: InstagramLookupStatus;
  username: string;
  reason?: string;
  display_name?: string | null;
  profile_picture_url?: string | null;
  followers_count?: number | null;
  following_count?: number | null;
  posts_count?: number | null;
  bio?: string | null;
  is_private?: boolean | null;
  is_verified_on_instagram?: boolean | null;
  source?: string | null;
}

export const INSTAGRAM_HANDLE_RE = /^[a-z0-9_](?:[a-z0-9._]{0,28}[a-z0-9_])?$/;

export function normalizeInstagramInput(value: string): string {
  return value.trim().toLowerCase().replace(/^@+/, "").replace(/[^a-z0-9._]/g, "");
}

export function formatInstagramFollowers(count: number | null | undefined): string | null {
  if (count == null || count < 0) return null;
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M followers`;
  }
  if (count >= 1_000) {
    return `${Math.round(count / 1_000)}K followers`;
  }
  return `${count} followers`;
}

export function getInstagramHint(handle: string): string {
  if (!handle) {
    return "Letters, numbers, periods, and underscores only.";
  }
  if (handle.length > 30) {
    return "Handle is too long (30 characters max).";
  }
  if (!INSTAGRAM_HANDLE_RE.test(handle)) {
    return "Cannot start or end with a period.";
  }
  return "Looks good.";
}
