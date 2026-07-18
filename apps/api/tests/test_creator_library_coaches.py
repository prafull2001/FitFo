from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services import creator_library_db


class _Result:
    def __init__(self, data):
        self.data = data


class _Query:
    def __init__(self, table: str, store: dict):
        self.table = table
        self.store = store
        self._filters: list[tuple[str, str]] = []

    @property
    def not_(self):
        return self

    def select(self, *_a, **_k):
        return self

    def is_(self, _col, _val):
        return self

    def neq(self, col, val):
        self._filters.append((col, val))
        return self

    def order(self, *_a, **_k):
        return self

    def eq(self, col, val):
        self._filters.append((col, val))
        return self

    def limit(self, *_a, **_k):
        return self

    def insert(self, payload):
        row = {**payload, "id": "creator-new"}
        self.store.setdefault("creators", []).append(row)
        return _InsertResult(row)

    def update(self, patch):
        self.store["last_update"] = patch
        return self

    def execute(self):
        if self.table == "coaching_coaches":
            rows = [
                row
                for row in self.store.get("coaching_coaches", [])
                if row.get("handle") not in (None, "")
            ]
            return _Result(rows)
        if self.table == "library_workouts":
            return _Result(self.store.get("library_workouts", []))
        if self.table == "creators":
            handle_filter = next(
                (val for col, val in self._filters if col == "handle"), None
            )
            platform_filter = next(
                (val for col, val in self._filters if col == "platform"), None
            )
            rows = self.store.get("creators", [])
            if handle_filter is not None:
                rows = [
                    row
                    for row in rows
                    if row.get("handle") == handle_filter
                    and (
                        platform_filter is None
                        or row.get("platform") == platform_filter
                    )
                ]
            return _Result(rows[:1] if rows else [])
        return _Result([])


class _InsertResult:
    def __init__(self, row):
        self._row = row

    def execute(self):
        return _Result([self._row])


class _Supabase:
    def __init__(self, store: dict):
        self.store = store

    def table(self, name: str):
        return _Query(name, self.store)


class ListCreatorsWithCountsTests(unittest.TestCase):
    def test_lists_linked_coaches_from_db(self) -> None:
        store = {
            "coaching_coaches": [
                {
                    "id": "coach-1",
                    "name": "Jacob Oestreicher",
                    "handle": "jacoboestreichercoaching",
                    "creator_id": "creator-1",
                    "bio": "Hypertrophy coach",
                    "created_at": "2026-01-01T00:00:00Z",
                },
                {
                    "id": "coach-2",
                    "name": "Demo",
                    "handle": "demo",
                    "created_at": "2026-01-02T00:00:00Z",
                },
            ],
            "creators": [
                {
                    "id": "creator-1",
                    "platform": "tiktok",
                    "handle": "jacoboestreichercoaching",
                    "display_name": "Jacob Oestreicher",
                    "tagline": "Hypertrophy Coach",
                }
            ],
            "library_workouts": [
                {
                    "creator_id": "creator-1",
                    "approval_status": "approved",
                    "processing_status": "ready",
                },
                {
                    "creator_id": "creator-1",
                    "approval_status": "pending",
                    "processing_status": "ready",
                },
            ],
        }

        with (
            patch(
                "app.services.creator_library_db.get_supabase",
                return_value=_Supabase(store),
            ),
            patch(
                "app.services.corpus_db.get_creator_by_id",
                side_effect=lambda cid: next(
                    (row for row in store["creators"] if row["id"] == cid), None
                ),
            ),
            patch(
                "app.services.corpus_db.corpus_counts_by_creator",
                side_effect=lambda cids: {
                    str(cid): {"sources": 0, "chunks": 0, "approved_chunks": 0}
                    for cid in cids
                },
            ),
            patch(
                "app.services.corpus_db.get_creator_by_handle",
                side_effect=lambda platform, handle: next(
                    (
                        row
                        for row in store["creators"]
                        if row["platform"] == platform and row["handle"] == handle
                    ),
                    None,
                ),
            ),
        ):
            items = creator_library_db.list_creators_with_counts()

        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["handle"], "jacoboestreichercoaching")
        self.assertEqual(items[0]["counts"]["total"], 2)
        self.assertEqual(items[0]["counts"]["approved"], 1)
        self.assertEqual(items[0]["counts"]["pending"], 1)


if __name__ == "__main__":
    unittest.main()
