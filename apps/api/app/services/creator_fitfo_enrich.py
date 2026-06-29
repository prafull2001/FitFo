from __future__ import annotations

"""
Per-coach FitFo enrichment.

Triggered per creator from the admin Creators tab. Scrapes a small, fast sample
of one creator's recent TikToks + comments, classifies the creator into:

  - Type 1 (type_a) — extract from existing instructional content; posts are
    the source of truth for the training profile.
  - Type 2 (type_b) — infer demand from comments, then collect missing
    knowledge from the creator (questionnaire + gaps).

then enriches the creator's ``creators.metadata.fitfo`` blob with a structured
training profile, a creator questionnaire (the still-missing training fields),
and comment demand clusters. Writes via the same ``creator_library_db`` patch
path the social-profile enrich uses, so the result flows straight to the
Creators tab (which already returns ``metadata``).

Type-conditional cost: Type 1 is the data-heavy path (transcribe ≤10 videos +
extract instructional content + comments). Type 2 skips transcription and uses
comments only. Both produce a questionnaire; Type 1 just pre-fills more of it.
"""

import logging
from datetime import datetime, timezone
from typing import Any, Optional

from app.services import (
    apify_tiktok_profile,
    apify_tiktok_comments,
    corpus_db,
    creator_library_db,
    llm_json,
    transcribe_only,
)
from app.services.launch_creators import normalize_handle

_log = logging.getLogger(__name__)

# Quick-by-design caps (see plan): keep a per-coach click fast.
MAX_VIDEOS = 10
COMMENTS_PER_VIDEO = 20

# The training fields we want a complete profile to carry (the questionnaire).
TRAINING_PROFILE_FIELDS = (
    "weekly_split",
    "training_frequency",
    "muscle_priorities",
    "favorite_exercises",
    "avoided_exercises",
    "rep_ranges",
    "progression_style",
    "beginner_recommendations",
    "intermediate_recommendations",
    "core_principles",
)

VALID_TYPES = ("type_a", "type_b", "hybrid")


class CreatorFitfoEnrichError(RuntimeError):
    pass


# ─── prompts ────────────────────────────────────────────────────────────────

_CLASSIFY_SYSTEM = """\
You classify a fitness creator from a sample of their recent short-form videos \
and top comments. Decide whether the creator mostly TEACHES (instruction, \
explanations, exercise demos, programming advice, form cues) or mostly posts \
content where audience demand lives in comments more than in the posts themselves \
(lifestyle, physique, motivation, personality — little direct instruction). \
Return ONLY JSON:
{"creator_type": "type_a" | "type_b" | "hybrid", "confidence": 0..1, \
"instructional_ratio": 0..1, "rationale": str}
type_a = Type 1: extract training profile from existing instructional content. \
type_b = Type 2: infer demand from comments, then collect missing knowledge \
from the creator. hybrid = a real mix of both. instructional_ratio is the \
fraction of sampled posts that actually teach. Keep rationale to one sentence."""

_EXTRACT_SYSTEM = """\
You build a structured training profile for a fitness creator from their video \
transcripts and captions. Use ONLY what the content supports; leave a field \
empty (null or []) when the content doesn't cover it. Return ONLY JSON:
{"training_profile": {"weekly_split": str|null, "training_frequency": str|null, \
"muscle_priorities": [str], "favorite_exercises": [str], \
"avoided_exercises": [str], "rep_ranges": str|null, \
"progression_style": str|null, "beginner_recommendations": [str], \
"intermediate_recommendations": [str], "core_principles": [str]}, \
"key_teaching_points": [str], \
"exercises": [{"name": str, "target_muscles": [str], "cues": [str]}]}"""

_CLUSTER_SYSTEM = """\
You analyze the comments under a fitness creator's videos to surface audience \
demand. Group comments into 3-8 demand clusters. For each cluster return the \
real audience ask, how common it is, and the product opportunity it implies. \
Return ONLY JSON:
{"demand_clusters": [{"topic": str, "frequency": int, "top_comments": [str], \
"total_likes": int, "buyer_intent": "low" | "medium" | "high", \
"product_opportunity": str, "suggested_fitfo_object": str}], \
"suggested_products": [str]}
suggested_fitfo_object is one of: workout, split, program, exercise, \
coaching_rule, sales_copy, community_prompt. frequency = number of sampled \
comments in the cluster. total_likes = summed likes of those comments."""


# ─── helpers ────────────────────────────────────────────────────────────────


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _normalize_type(value: Any) -> str:
    text = str(value or "").strip().lower()
    return text if text in VALID_TYPES else "type_b"


def _profile_completeness(profile: dict[str, Any]) -> tuple[float, list[str]]:
    """Fraction of training fields that carry a value, plus the missing ones."""
    missing: list[str] = []
    filled = 0
    for field in TRAINING_PROFILE_FIELDS:
        value = profile.get(field)
        has_value = bool(value) if not isinstance(value, str) else bool(value.strip())
        if has_value:
            filled += 1
        else:
            missing.append(field)
    completeness = round(filled / len(TRAINING_PROFILE_FIELDS), 2)
    return completeness, missing


def _empty_training_profile() -> dict[str, Any]:
    return {
        "weekly_split": None,
        "training_frequency": None,
        "muscle_priorities": [],
        "favorite_exercises": [],
        "avoided_exercises": [],
        "rep_ranges": None,
        "progression_style": None,
        "beginner_recommendations": [],
        "intermediate_recommendations": [],
        "core_principles": [],
    }


def _video_summaries(videos: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Compact per-video records for the classifier (caption/hashtags/engagement)."""
    out: list[dict[str, Any]] = []
    for item in videos:
        out.append(
            {
                "caption": (apify_tiktok_profile.pick_caption(item) or "")[:500],
                "hashtags": _hashtags(item)[:12],
                "view_count": _int(item, "playCount", "viewCount"),
                "like_count": _int(item, "diggCount", "likeCount"),
                "comment_count": _int(item, "commentCount"),
            }
        )
    return out


def _hashtags(item: dict[str, Any]) -> list[str]:
    raw = item.get("hashtags")
    tags: list[str] = []
    if isinstance(raw, list):
        for entry in raw:
            name = entry.get("name") if isinstance(entry, dict) else entry
            if isinstance(name, str) and name.strip():
                tags.append(name.strip().lstrip("#").lower())
    return list(dict.fromkeys(tags))


def _int(item: dict[str, Any], *keys: str) -> Optional[int]:
    for key in keys:
        value = item.get(key)
        if isinstance(value, bool):
            continue
        if isinstance(value, (int, float)):
            return int(value)
        if isinstance(value, str) and value.strip().isdigit():
            return int(value.strip())
    return None


# ─── main entry point ───────────────────────────────────────────────────────


async def enrich_creator_fitfo(
    creator_id: str,
    *,
    force: bool = False,
    creator_type_override: str | None = None,
) -> dict[str, Any]:
    """Classify a creator and write the FitFo enrichment onto their row."""
    creator = corpus_db.get_creator_by_id(creator_id)
    if not creator:
        return {"found": False, "creator_id": creator_id, "error": "not_found"}

    platform = (creator.get("platform") or "tiktok").strip().lower()
    handle = normalize_handle(str(creator.get("handle") or ""))
    if not handle:
        return {"found": False, "creator_id": creator_id, "error": "missing_handle"}
    if platform != "tiktok":
        return {
            "found": False,
            "creator_id": creator_id,
            "error": f"unsupported_platform:{platform}",
        }

    # 1. Scrape a small sample of recent videos.
    try:
        raw_videos = await apify_tiktok_profile.fetch_profile_videos(
            handle, results_per_page=MAX_VIDEOS
        )
    except Exception as exc:  # noqa: BLE001 - surface scrape failures to caller
        raise CreatorFitfoEnrichError(f"video scrape failed: {exc}") from exc
    videos = raw_videos[:MAX_VIDEOS]
    video_urls = [
        url
        for url in (apify_tiktok_profile.pick_video_url(v) for v in videos)
        if url
    ]

    # 2. Scrape a small sample of comments (demand signal).
    comments: list[dict[str, Any]] = []
    if video_urls:
        try:
            raw_comments = await apify_tiktok_comments.fetch_comments(
                video_urls, comments_per_post=COMMENTS_PER_VIDEO
            )
            comments = [
                apify_tiktok_comments.normalize_comment(c) for c in raw_comments
            ]
        except Exception as exc:  # noqa: BLE001 - comments are best-effort
            _log.info("[fitfo-enrich] comment scrape failed for %s: %s", handle, exc)

    # 3. Classify creator type (cheap; captions + hashtags + comment sample),
    #    unless admin picked Type 1 / Type 2 manually.
    manual_override = (
        str(creator_type_override or "").strip().lower()
        if creator_type_override
        else ""
    )
    type_source = "auto"
    if manual_override and manual_override != "auto":
        creator_type = _normalize_type(manual_override)
        classification: dict[str, Any] = {
            "confidence": 1.0,
            "instructional_ratio": (
                1.0
                if creator_type == "type_a"
                else 0.0
                if creator_type == "type_b"
                else 0.5
            ),
            "rationale": "Manually selected in admin.",
        }
        type_source = "manual"
    else:
        classification = await llm_json.chat_json(
            _CLASSIFY_SYSTEM,
            {
                "handle": handle,
                "videos": _video_summaries(videos),
                "comment_sample": [c["text"] for c in comments[:40] if c.get("text")],
            },
            label="classify",
        )
        creator_type = _normalize_type(classification.get("creator_type"))

    # 4. Branch: Type 1 transcribes + extracts; Type 2 skips transcription.
    transcribed = False
    training_profile = _empty_training_profile()
    key_teaching_points: list[str] = []
    exercises: list[dict[str, Any]] = []

    if creator_type in ("type_a", "hybrid"):
        transcripts = await _transcribe_videos(video_urls)
        transcribed = any(t.strip() for t in transcripts)
        extraction = await llm_json.chat_json(
            _EXTRACT_SYSTEM,
            {
                "transcripts": [t[:4000] for t in transcripts if t.strip()],
                "captions": [
                    (apify_tiktok_profile.pick_caption(v) or "")[:500] for v in videos
                ],
            },
            label="extract",
        )
        extracted = extraction.get("training_profile")
        if isinstance(extracted, dict):
            training_profile = {**training_profile, **_clean_profile(extracted)}
        key_teaching_points = _str_list(extraction.get("key_teaching_points"))
        raw_exercises = extraction.get("exercises")
        if isinstance(raw_exercises, list):
            exercises = [e for e in raw_exercises if isinstance(e, dict)]

    completeness, missing_fields = _profile_completeness(training_profile)

    # 5. Comment demand clusters (both types).
    demand_clusters: list[dict[str, Any]] = []
    suggested_products: list[str] = []
    if comments:
        cluster_result = await llm_json.chat_json(
            _CLUSTER_SYSTEM,
            {
                "comments": [
                    {"text": c["text"], "likes": c["like_count"]}
                    for c in comments
                    if c.get("text")
                ][:200]
            },
            label="cluster",
        )
        raw_clusters = cluster_result.get("demand_clusters")
        if isinstance(raw_clusters, list):
            demand_clusters = [c for c in raw_clusters if isinstance(c, dict)]
        suggested_products = _str_list(cluster_result.get("suggested_products"))

    # 6. Assemble + write the enrichment blob.
    fitfo = {
        "creator_type": creator_type,
        "creator_type_source": type_source,
        "confidence": _num(classification.get("confidence")),
        "instructional_ratio": _num(classification.get("instructional_ratio")),
        "rationale": str(classification.get("rationale") or "").strip() or None,
        "transcribed": transcribed,
        "training_profile": training_profile,
        "training_profile_completeness": completeness,
        "missing_fields": missing_fields,
        "key_teaching_points": key_teaching_points,
        "demand_clusters": demand_clusters,
        "suggested_products": suggested_products,
        "exercises": exercises,
        "sample": {"videos": len(videos), "comments": len(comments)},
        "enriched_at": _utc_now_iso(),
    }

    existing_metadata = dict(creator.get("metadata") or {})
    existing_metadata["fitfo"] = fitfo
    patch: dict[str, Any] = {"metadata": existing_metadata}
    creator_library_db.update_creator(creator_id, fields=patch)

    return {
        "found": True,
        "creator_id": creator_id,
        "handle": handle,
        "creator_type": creator_type,
        "confidence": fitfo["confidence"],
        "transcribed": transcribed,
        "videos": len(videos),
        "comments": len(comments),
        "demand_clusters": len(demand_clusters),
        "training_profile_completeness": completeness,
        "missing_fields": missing_fields,
        "updated_fields": sorted(patch.keys()),
    }


async def _transcribe_videos(video_urls: list[str]) -> list[str]:
    """Transcribe each video URL best-effort; failures yield an empty string."""
    transcripts: list[str] = []
    for url in video_urls:
        try:
            result = await transcribe_only.transcribe_tiktok_url(url)
            transcripts.append((result.text or "").strip())
        except Exception as exc:  # noqa: BLE001 - one bad video shouldn't abort
            _log.info("[fitfo-enrich] transcription failed for %s: %s", url, exc)
            transcripts.append("")
    return transcripts


def _clean_profile(profile: dict[str, Any]) -> dict[str, Any]:
    """Keep only known training-profile fields from an LLM extraction."""
    return {k: profile[k] for k in TRAINING_PROFILE_FIELDS if k in profile}


def _str_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(v).strip() for v in value if isinstance(v, (str, int, float)) and str(v).strip()]


def _num(value: Any) -> Optional[float]:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value.strip())
        except ValueError:
            return None
    return None
