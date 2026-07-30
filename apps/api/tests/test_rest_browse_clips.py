from unittest.mock import MagicMock, patch

from app.services import rest_browse_clips


def _row(handle: str, video_id: str, url: str, posted_at: str) -> dict:
    return {
        "id": f"row-{video_id}",
        "external_id": video_id,
        "url": url,
        "caption": f"clip {video_id}",
        "thumbnail_url": None,
        "posted_at": posted_at,
        "author_handle": handle,
        "like_count": 10,
        "view_count": 100,
        "duration_seconds": 21.5,
    }


def _supa_returning(rows: list) -> MagicMock:
    supa = MagicMock()
    query = supa.table.return_value.select.return_value
    chain = (
        query.eq.return_value.in_.return_value.not_.is_.return_value
        .order.return_value.limit.return_value
    )
    chain.execute.return_value.data = rows
    return supa


def test_empty_handles_short_circuits_without_db():
    with patch.object(rest_browse_clips, "get_supabase") as supa:
        assert rest_browse_clips.list_rest_browse_clips([]) == []
    supa.assert_not_called()


def test_interleaves_handles_and_drops_profile_urls():
    rows = [
        _row("nunoliftz", "n1", "https://www.tiktok.com/@nunoliftz/video/111", "2026-07-29"),
        _row("nunoliftz", "n2", "https://www.tiktok.com/@nunoliftz/video/112", "2026-07-28"),
        # Profile URL — not playable, must be dropped.
        _row("nunoliftz", "n3", "https://www.tiktok.com/@nunoliftz", "2026-07-27"),
        _row("@jesse_wilson7", "j1", "https://www.tiktok.com/@jesse_wilson7/video/221", "2026-07-29"),
        # Handle outside the requested roster is ignored even if returned.
        _row("someoneelse", "x1", "https://www.tiktok.com/@someoneelse/video/999", "2026-07-29"),
    ]
    with patch.object(
        rest_browse_clips, "get_supabase", return_value=_supa_returning(rows)
    ):
        clips = rest_browse_clips.list_rest_browse_clips(
            ["@nunoliftz", "jesse_wilson7"], limit=10
        )

    assert [c["id"] for c in clips] == ["n1", "j1", "n2"]
    # Stored "@handle" spelling is normalized on the way out.
    assert clips[1]["handle"] == "jesse_wilson7"


def test_db_failure_returns_empty():
    supa = MagicMock()
    supa.table.side_effect = RuntimeError("boom")
    with patch.object(rest_browse_clips, "get_supabase", return_value=supa):
        assert rest_browse_clips.list_rest_browse_clips(["nunoliftz"]) == []
