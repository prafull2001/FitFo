/**
 * Typed client for the creator data-ingestion pipeline endpoints
 * (/api/admin/creators/* and /api/admin/content-items/*).
 *
 * Every request goes through the FastAPI backend at NEXT_PUBLIC_API_URL. The
 * routes are gated server-side by CORPUS_ADMIN_ENABLED=1; if that's not set,
 * every call returns 503 with `detail`.
 */

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export class PipelineApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "PipelineApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(body);
      message = parsed.detail || message;
    } catch {
      if (body) message = body;
    }
    throw new PipelineApiError(res.status, message);
  }
  return res.json() as Promise<T>;
}

// ─── types ──────────────────────────────────────────────────────────────────

export type SyncMode = "recent" | "backfill";

export type ContentStage =
  | "discovered"
  | "asset_downloading"
  | "asset_stored"
  | "transcribing"
  | "classifying"
  | "extracting_knowledge"
  | "generating_content"
  | "needs_review"
  | "failed";

export const PROCESSING_STAGES: ContentStage[] = [
  "asset_downloading",
  "asset_stored",
  "transcribing",
  "classifying",
  "extracting_knowledge",
  "generating_content",
];

export type GeneratedKind =
  | "workout_draft"
  | "community_post"
  | "exercise_cue"
  | "faq_answer"
  | "sales_post";

export interface CreatorSource {
  id: string;
  creator_id: string;
  platform: string;
  source_type: string;
  source_value: string;
  sync_enabled: boolean;
  last_synced_at: string | null;
  backfill_completed: boolean;
  created_at: string;
  updated_at: string;
}

export interface SyncRun {
  id: string;
  creator_id: string;
  source_id: string;
  platform: string;
  mode: SyncMode;
  status: "queued" | "running" | "completed" | "failed";
  current_stage: string | null;
  items_found: number;
  items_created: number;
  items_updated: number;
  items_failed: number;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export type PipelinePlatform = "tiktok" | "instagram";

export interface PipelineSummary {
  creator: {
    id: string;
    handle: string | null;
    display_name: string | null;
    platform: string | null;
  };
  videos_found: number;
  new_videos: number;
  processing: number;
  failed: number;
  needs_review: number;
  generated_content: number;
  /** @deprecated use sources.tiktok */
  source: CreatorSource | null;
  sources: {
    tiktok: CreatorSource | null;
    instagram: CreatorSource | null;
  };
  last_sync_run: SyncRun | null;
}

export interface ContentItem {
  id: string;
  creator_id: string;
  source_id: string | null;
  platform: string;
  external_id: string;
  url: string | null;
  caption: string | null;
  posted_at: string | null;
  thumbnail_url: string | null;
  view_count: number | null;
  like_count: number | null;
  comment_count: number | null;
  share_count: number | null;
  favorite_count: number | null;
  hashtags: string[];
  status: string;
  current_stage: ContentStage;
  error: string | null;
  created_at: string;
  updated_at: string;
  generated_count?: number;
}

export interface GeneratedContent {
  id: string;
  content_item_id: string;
  creator_id: string;
  kind: GeneratedKind;
  title: string | null;
  body: Record<string, unknown>;
  status: "needs_review" | "approved" | "rejected";
  created_at: string;
  updated_at: string;
}

export interface ContentItemDetail {
  item: ContentItem;
  assets: Array<Record<string, unknown>>;
  processing_jobs: Array<Record<string, unknown>>;
  generated_content: GeneratedContent[];
}

// ─── endpoints ──────────────────────────────────────────────────────────────

export async function addPipelineSource(
  creatorId: string,
  platform: PipelinePlatform,
  sourceValue: string,
): Promise<{ source: CreatorSource }> {
  return request(`/api/admin/creators/${creatorId}/sources`, {
    method: "POST",
    body: JSON.stringify({
      platform,
      source_type: "profile",
      source_value: sourceValue,
      sync_enabled: true,
    }),
  });
}

/** @deprecated use addPipelineSource */
export async function addTikTokSource(
  creatorId: string,
  sourceValue: string,
): Promise<{ source: CreatorSource }> {
  return addPipelineSource(creatorId, "tiktok", sourceValue);
}

export async function getPipeline(creatorId: string): Promise<PipelineSummary> {
  return request(`/api/admin/creators/${creatorId}/pipeline`);
}

export async function syncCreatorSource(
  creatorId: string,
  platform: PipelinePlatform,
  mode: SyncMode,
  limit: number,
): Promise<{ sync_run_id: string; status: string }> {
  return request(`/api/admin/creators/${creatorId}/sync`, {
    method: "POST",
    body: JSON.stringify({ platform, mode, limit }),
  });
}

/** @deprecated use syncCreatorSource */
export async function syncTikTok(
  creatorId: string,
  mode: SyncMode,
  limit: number,
): Promise<{ sync_run_id: string; status: string }> {
  return syncCreatorSource(creatorId, "tiktok", mode, limit);
}

export async function getSyncRun(
  syncRunId: string,
): Promise<{ sync_run: SyncRun }> {
  return request(`/api/admin/creator-sync-runs/${syncRunId}`);
}

export async function listContentItems(
  creatorId: string,
  opts?: { stage?: string; status?: string },
): Promise<{ items: ContentItem[] }> {
  const params = new URLSearchParams();
  if (opts?.stage) params.set("stage", opts.stage);
  if (opts?.status) params.set("status", opts.status);
  const qs = params.toString();
  return request(
    `/api/admin/creators/${creatorId}/content-items${qs ? `?${qs}` : ""}`,
  );
}

export async function getContentItem(
  contentItemId: string,
): Promise<ContentItemDetail> {
  return request(`/api/admin/content-items/${contentItemId}`);
}

export async function reprocessContentItem(
  contentItemId: string,
): Promise<{ status: string; content_item_id: string }> {
  return request(`/api/admin/content-items/${contentItemId}/reprocess`, {
    method: "POST",
  });
}

export async function refreshCreatorThumbnails(
  creatorId: string,
): Promise<{ status: string; creator_id: string }> {
  return request(`/api/admin/creators/${creatorId}/refresh-thumbnails`, {
    method: "POST",
  });
}

export async function listGeneratedContent(
  creatorId: string,
  status?: string,
): Promise<{ items: GeneratedContent[] }> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return request(`/api/admin/creators/${creatorId}/generated-content${qs}`);
}
