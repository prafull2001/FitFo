"""Persist coach marketing-materials drafts (meal photos + notes + macros)."""

from __future__ import annotations

import logging
import os
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Mapping, Optional, Sequence

from app.services.coaching_db import get_coaching_supabase
from app.services.supabase_db import (
    detect_profile_image_payload,
    profile_avatar_public_url,
    upload_bytes_to_storage,
)

_LOG = logging.getLogger(__name__)

_BATCHES = "coaching_marketing_batches"
_NOTES = "coaching_marketing_batch_note_photos"
_SLIDES = "coaching_marketing_batch_slides"

MAX_MEAL_PHOTOS = 6
MAX_NOTE_PHOTOS = 4
MAX_IMAGE_BYTES = 12 * 1024 * 1024

_STYLES = frozenset({"sleek", "stack", "minimal"})


class MarketingBatchError(Exception):
    """User-facing marketing batch error."""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _bucket() -> str:
    return (os.environ.get("SUPABASE_AVATAR_BUCKET") or "profile-avatars").strip()


def _accessible_coach_ids(coach_id: str) -> List[str]:
    """Jacob/Nuno duo share one materials draft; otherwise just this coach."""
    try:
        from app.services.coaching_cohort import _jacob_nuno_coach_ids

        jn = _jacob_nuno_coach_ids()
        if coach_id in jn:
            return sorted(jn)
    except Exception:
        _LOG.debug("marketing batch cohort lookup failed", exc_info=True)
    return [coach_id]


def _upload_image(
    *,
    coach_id: str,
    batch_id: str,
    kind: str,
    data: bytes,
) -> tuple[str, str, str]:
    if not data:
        raise MarketingBatchError("The photo was empty.")
    if len(data) > MAX_IMAGE_BYTES:
        raise MarketingBatchError("That photo is too large. Try a smaller one.")
    try:
        content_type = detect_profile_image_payload(data)
    except ValueError as exc:
        raise MarketingBatchError(str(exc)) from exc
    ext = "jpg" if content_type == "image/jpeg" else "png" if content_type == "image/png" else "webp"
    path = f"coaching/marketing/{coach_id}/{batch_id}/{kind}-{uuid.uuid4().hex}.{ext}"
    bucket = _bucket()
    upload_bytes_to_storage(
        path=path,
        content=data,
        content_type=content_type,
        bucket=bucket,
        upsert=False,
    )
    return path, profile_avatar_public_url(bucket=bucket, object_path=path), content_type


def _remove_storage_paths(paths: Sequence[str]) -> None:
    cleaned = [p.strip() for p in paths if p and str(p).strip()]
    if not cleaned:
        return
    try:
        get_coaching_supabase().storage.from_(_bucket()).remove(cleaned)
    except Exception:
        _LOG.warning("Could not remove marketing storage objects", exc_info=True)


def _format_note(row: Mapping[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(row["id"]),
        "sort_index": int(row.get("sort_index") or 0),
        "photo_url": str(row.get("photo_url") or ""),
        "content_type": row.get("content_type"),
    }


def _format_slide(row: Mapping[str, Any]) -> Dict[str, Any]:
    portions = row.get("portions") if isinstance(row.get("portions"), list) else []
    items = row.get("items") if isinstance(row.get("items"), list) else []
    return {
        "id": str(row["id"]),
        "sort_index": int(row.get("sort_index") or 0),
        "meal_photo_url": str(row.get("meal_photo_url") or ""),
        "meal_name": str(row.get("meal_name") or "Meal"),
        "calories": int(row.get("calories") or 0),
        "protein_g": int(row.get("protein_g") or 0),
        "carbs_g": int(row.get("carbs_g") or 0),
        "fat_g": int(row.get("fat_g") or 0),
        "portions": portions,
        "items": items,
    }


def _format_batch(
    batch: Mapping[str, Any],
    *,
    slides: Sequence[Mapping[str, Any]],
    notes: Sequence[Mapping[str, Any]],
) -> Dict[str, Any]:
    return {
        "id": str(batch["id"]),
        "coach_id": str(batch["coach_id"]),
        "status": str(batch.get("status") or "draft"),
        "note": str(batch.get("note") or ""),
        "show_portions": bool(batch.get("show_portions", True)),
        "overlay_style": str(batch.get("overlay_style") or "sleek"),
        "updated_at": batch.get("updated_at"),
        "created_at": batch.get("created_at"),
        "note_photos": [_format_note(n) for n in sorted(notes, key=lambda r: int(r.get("sort_index") or 0))],
        "slides": [_format_slide(s) for s in sorted(slides, key=lambda r: int(r.get("sort_index") or 0))],
    }


def get_current_batch(coach_id: str) -> Optional[Dict[str, Any]]:
    """Return the active draft for this coach (or duo partner), if any."""
    ids = _accessible_coach_ids(coach_id)
    supa = get_coaching_supabase()
    rows = (
        supa.table(_BATCHES)
        .select("*")
        .in_("coach_id", ids)
        .eq("status", "draft")
        .order("updated_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return None
    batch = rows[0]
    batch_id = str(batch["id"])
    slides = (
        supa.table(_SLIDES)
        .select("*")
        .eq("batch_id", batch_id)
        .order("sort_index")
        .execute()
        .data
        or []
    )
    notes = (
        supa.table(_NOTES)
        .select("*")
        .eq("batch_id", batch_id)
        .order("sort_index")
        .execute()
        .data
        or []
    )
    return _format_batch(batch, slides=slides, notes=notes)


def _archive_drafts_for(coach_ids: Sequence[str]) -> None:
    if not coach_ids:
        return
    supa = get_coaching_supabase()
    existing = (
        supa.table(_BATCHES)
        .select("id")
        .in_("coach_id", list(coach_ids))
        .eq("status", "draft")
        .execute()
        .data
        or []
    )
    now = _now_iso()
    for row in existing:
        supa.table(_BATCHES).update({"status": "archived", "updated_at": now}).eq(
            "id", row["id"]
        ).execute()


def replace_draft_batch(
    coach_id: str,
    *,
    note: str,
    show_portions: bool,
    overlay_style: str,
    meal_images: Sequence[tuple[bytes, Mapping[str, Any]]],
    note_images: Sequence[bytes],
) -> Dict[str, Any]:
    """Replace the active draft with a new set of meal/note photos + macros."""
    style = (overlay_style or "sleek").strip().lower()
    if style not in _STYLES:
        style = "sleek"
    meals = list(meal_images)[:MAX_MEAL_PHOTOS]
    notes = list(note_images)[:MAX_NOTE_PHOTOS]
    if not meals:
        raise MarketingBatchError("Add at least one meal photo.")

    owner_ids = _accessible_coach_ids(coach_id)
    _archive_drafts_for(owner_ids)

    batch_id = str(uuid.uuid4())
    now = _now_iso()
    supa = get_coaching_supabase()
    batch_row = {
        "id": batch_id,
        "coach_id": coach_id,
        "status": "draft",
        "note": (note or "")[:2000],
        "show_portions": bool(show_portions),
        "overlay_style": style,
        "created_at": now,
        "updated_at": now,
    }
    inserted = supa.table(_BATCHES).insert(batch_row).execute().data
    if not inserted:
        raise MarketingBatchError("Could not save marketing batch.")

    slide_rows: List[Dict[str, Any]] = []
    note_rows: List[Dict[str, Any]] = []
    uploaded_paths: List[str] = []

    try:
        for i, (raw, meta) in enumerate(meals):
            path, url, _ct = _upload_image(
                coach_id=coach_id, batch_id=batch_id, kind=f"meal-{i}", data=raw
            )
            uploaded_paths.append(path)
            portions = meta.get("portions") if isinstance(meta.get("portions"), list) else []
            items = meta.get("items") if isinstance(meta.get("items"), list) else []
            slide_rows.append(
                {
                    "id": str(uuid.uuid4()),
                    "batch_id": batch_id,
                    "coach_id": coach_id,
                    "sort_index": i,
                    "meal_photo_path": path,
                    "meal_photo_url": url,
                    "meal_name": str(meta.get("meal_name") or "Meal")[:120],
                    "calories": max(0, int(meta.get("calories") or 0)),
                    "protein_g": max(0, int(meta.get("protein_g") or 0)),
                    "carbs_g": max(0, int(meta.get("carbs_g") or 0)),
                    "fat_g": max(0, int(meta.get("fat_g") or 0)),
                    "portions": portions[:8],
                    "items": items[:12],
                    "created_at": now,
                    "updated_at": now,
                }
            )

        for i, raw in enumerate(notes):
            path, url, ct = _upload_image(
                coach_id=coach_id, batch_id=batch_id, kind=f"note-{i}", data=raw
            )
            uploaded_paths.append(path)
            note_rows.append(
                {
                    "id": str(uuid.uuid4()),
                    "batch_id": batch_id,
                    "coach_id": coach_id,
                    "sort_index": i,
                    "storage_path": path,
                    "photo_url": url,
                    "content_type": ct,
                    "created_at": now,
                }
            )

        if slide_rows:
            supa.table(_SLIDES).insert(slide_rows).execute()
        if note_rows:
            supa.table(_NOTES).insert(note_rows).execute()
    except Exception:
        _remove_storage_paths(uploaded_paths)
        try:
            supa.table(_BATCHES).delete().eq("id", batch_id).execute()
        except Exception:
            pass
        raise

    return _format_batch(inserted[0], slides=slide_rows, notes=note_rows)


def update_batch_prefs(
    coach_id: str,
    *,
    note: Optional[str] = None,
    show_portions: Optional[bool] = None,
    overlay_style: Optional[str] = None,
) -> Dict[str, Any]:
    batch = get_current_batch(coach_id)
    if not batch:
        raise MarketingBatchError("No saved materials batch yet.")
    owner_ids = _accessible_coach_ids(coach_id)
    if batch["coach_id"] not in owner_ids:
        raise MarketingBatchError("Batch not found.")

    patch: Dict[str, Any] = {"updated_at": _now_iso()}
    if note is not None:
        patch["note"] = note[:2000]
    if show_portions is not None:
        patch["show_portions"] = bool(show_portions)
    if overlay_style is not None:
        style = overlay_style.strip().lower()
        if style in _STYLES:
            patch["overlay_style"] = style

    supa = get_coaching_supabase()
    updated = (
        supa.table(_BATCHES)
        .update(patch)
        .eq("id", batch["id"])
        .execute()
        .data
    )
    if not updated:
        raise MarketingBatchError("Could not update batch.")
    refreshed = get_current_batch(coach_id)
    if not refreshed:
        raise MarketingBatchError("Could not update batch.")
    return refreshed


def update_slide(
    coach_id: str,
    slide_id: str,
    *,
    meal_name: Optional[str] = None,
    calories: Optional[int] = None,
    protein_g: Optional[int] = None,
    carbs_g: Optional[int] = None,
    fat_g: Optional[int] = None,
    portions: Optional[List[Dict[str, Any]]] = None,
    items: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    batch = get_current_batch(coach_id)
    if not batch:
        raise MarketingBatchError("No saved materials batch yet.")
    owner_ids = _accessible_coach_ids(coach_id)
    if batch["coach_id"] not in owner_ids:
        raise MarketingBatchError("Batch not found.")

    patch: Dict[str, Any] = {"updated_at": _now_iso()}
    if meal_name is not None:
        patch["meal_name"] = meal_name[:120] or "Meal"
    if calories is not None:
        patch["calories"] = max(0, int(calories))
    if protein_g is not None:
        patch["protein_g"] = max(0, int(protein_g))
    if carbs_g is not None:
        patch["carbs_g"] = max(0, int(carbs_g))
    if fat_g is not None:
        patch["fat_g"] = max(0, int(fat_g))
    if portions is not None:
        patch["portions"] = portions[:8]
    if items is not None:
        patch["items"] = items[:12]

    supa = get_coaching_supabase()
    updated = (
        supa.table(_SLIDES)
        .update(patch)
        .eq("id", slide_id)
        .eq("batch_id", batch["id"])
        .execute()
        .data
    )
    if not updated:
        raise MarketingBatchError("Slide not found.")

    # Touch batch updated_at so list ordering stays fresh.
    supa.table(_BATCHES).update({"updated_at": _now_iso()}).eq("id", batch["id"]).execute()
    refreshed = get_current_batch(coach_id)
    if not refreshed:
        raise MarketingBatchError("Could not update slide.")
    return refreshed


def replace_note_photos(coach_id: str, note_images: Sequence[bytes]) -> Dict[str, Any]:
    batch = get_current_batch(coach_id)
    if not batch:
        raise MarketingBatchError("No saved materials batch yet.")
    owner_ids = _accessible_coach_ids(coach_id)
    if batch["coach_id"] not in owner_ids:
        raise MarketingBatchError("Batch not found.")

    batch_id = batch["id"]
    owner = batch["coach_id"]
    supa = get_coaching_supabase()
    existing = (
        supa.table(_NOTES).select("storage_path").eq("batch_id", batch_id).execute().data or []
    )
    old_paths = [str(r.get("storage_path") or "") for r in existing]
    supa.table(_NOTES).delete().eq("batch_id", batch_id).execute()
    _remove_storage_paths(old_paths)

    now = _now_iso()
    note_rows: List[Dict[str, Any]] = []
    uploaded: List[str] = []
    try:
        for i, raw in enumerate(list(note_images)[:MAX_NOTE_PHOTOS]):
            path, url, ct = _upload_image(
                coach_id=owner, batch_id=batch_id, kind=f"note-{i}", data=raw
            )
            uploaded.append(path)
            note_rows.append(
                {
                    "id": str(uuid.uuid4()),
                    "batch_id": batch_id,
                    "coach_id": owner,
                    "sort_index": i,
                    "storage_path": path,
                    "photo_url": url,
                    "content_type": ct,
                    "created_at": now,
                }
            )
        if note_rows:
            supa.table(_NOTES).insert(note_rows).execute()
        supa.table(_BATCHES).update({"updated_at": now}).eq("id", batch_id).execute()
    except Exception:
        _remove_storage_paths(uploaded)
        raise

    refreshed = get_current_batch(coach_id)
    if not refreshed:
        raise MarketingBatchError("Could not save note photos.")
    return refreshed


def clear_draft(coach_id: str) -> None:
    """Archive the current draft (keeps storage for now; frees the draft slot)."""
    owner_ids = _accessible_coach_ids(coach_id)
    _archive_drafts_for(owner_ids)


def get_slide_meal_bytes(coach_id: str, slide_id: str) -> tuple[bytes, str]:
    """Download a stored meal photo for re-analysis."""
    batch = get_current_batch(coach_id)
    if not batch:
        raise MarketingBatchError("No saved materials batch yet.")
    slide = next((s for s in batch["slides"] if s["id"] == slide_id), None)
    if not slide:
        raise MarketingBatchError("Slide not found.")
    # Need storage path from DB
    supa = get_coaching_supabase()
    rows = (
        supa.table(_SLIDES)
        .select("meal_photo_path")
        .eq("id", slide_id)
        .eq("batch_id", batch["id"])
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise MarketingBatchError("Slide not found.")
    path = str(rows[0].get("meal_photo_path") or "")
    if not path:
        raise MarketingBatchError("Meal photo missing.")
    try:
        raw = get_coaching_supabase().storage.from_(_bucket()).download(path)
    except Exception as exc:
        raise MarketingBatchError("Could not load meal photo.") from exc
    if isinstance(raw, memoryview):
        raw = raw.tobytes()
    if not isinstance(raw, (bytes, bytearray)) or not raw:
        raise MarketingBatchError("Could not load meal photo.")
    return bytes(raw), "image/jpeg"


def get_note_photo_bytes(coach_id: str) -> List[tuple[bytes, str]]:
    batch = get_current_batch(coach_id)
    if not batch:
        return []
    supa = get_coaching_supabase()
    rows = (
        supa.table(_NOTES)
        .select("storage_path, content_type")
        .eq("batch_id", batch["id"])
        .order("sort_index")
        .execute()
        .data
        or []
    )
    out: List[tuple[bytes, str]] = []
    for row in rows:
        path = str(row.get("storage_path") or "")
        if not path:
            continue
        try:
            raw = supa.storage.from_(_bucket()).download(path)
        except Exception:
            continue
        if isinstance(raw, memoryview):
            raw = raw.tobytes()
        if not isinstance(raw, (bytes, bytearray)) or not raw:
            continue
        ct = str(row.get("content_type") or "image/jpeg")
        out.append((bytes(raw), ct))
    return out
