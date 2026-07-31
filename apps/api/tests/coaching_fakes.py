"""A small in-memory fake of the Supabase client for coaching tests.

Supports the subset of the query builder the coaching services use:
select / insert / update / upsert / delete, eq / is_ / order / limit / execute.
Rows are plain dicts kept in ``tables`` (name -> list[dict]); inserts
auto-assign an id.

Usage:
    db = FakeSupabase({"coaching_entitlements": [ {...} ]})
    with patch("app.services.coaching_client.get_coaching_supabase", return_value=db):
        ...
"""

from __future__ import annotations

import itertools
from typing import Any, Dict, List, Optional


class _Result:
    def __init__(self, data: Any):
        self.data = data


class _Query:
    def __init__(self, db: "FakeSupabase", name: str):
        self.db = db
        self.name = name
        self._op = "select"
        self._payload: Any = None
        self._on_conflict: Optional[str] = None
        self._filters: List[tuple] = []
        self._limit: Optional[int] = None
        self._order: Optional[tuple] = None
        self._range: Optional[tuple] = None

    # builders -------------------------------------------------------------
    def select(self, *_a, **_k) -> "_Query":
        # PostgREST allows `.update(...).select(...)` to request the affected
        # rows. Preserve the pending write operation in that form.
        if self._op == "select":
            self._op = "select"
        return self

    def insert(self, payload: Any) -> "_Query":
        self._op = "insert"
        self._payload = payload
        return self

    def update(self, payload: Dict[str, Any]) -> "_Query":
        self._op = "update"
        self._payload = payload
        return self

    def delete(self) -> "_Query":
        self._op = "delete"
        return self

    def upsert(self, payload: Any, on_conflict: Optional[str] = None) -> "_Query":
        self._op = "upsert"
        self._payload = payload
        self._on_conflict = on_conflict
        return self

    def eq(self, col: str, val: Any) -> "_Query":
        self._filters.append((col, val))
        return self

    def neq(self, col: str, val: Any) -> "_Query":
        self._filters.append(("__neq__", col, val))
        return self

    def is_(self, col: str, _val: Any) -> "_Query":
        # only used as `.is_(col, "null")` -> keep rows where col is falsy/None
        self._filters.append(("__isnull__", col))
        return self

    @property
    def not_(self) -> "_NotProxy":
        return _NotProxy(self)

    def in_(self, col: str, vals: List[Any]) -> "_Query":
        self._filters.append(("__in__", col, list(vals)))
        return self

    def lt(self, col: str, val: Any) -> "_Query":
        self._filters.append(("__lt__", col, val))
        return self

    def gt(self, col: str, val: Any) -> "_Query":
        self._filters.append(("__gt__", col, val))
        return self

    def lte(self, col: str, val: Any) -> "_Query":
        self._filters.append(("__lte__", col, val))
        return self

    def gte(self, col: str, val: Any) -> "_Query":
        self._filters.append(("__gte__", col, val))
        return self

    def order(self, col: str = "", *, desc: bool = False, **_k) -> "_Query":
        if col:
            self._order = (col, bool(desc))
        return self

    def limit(self, n: int) -> "_Query":
        self._limit = n
        return self

    def range(self, start: int, end: int) -> "_Query":
        # PostgREST range is inclusive on both ends.
        self._range = (int(start), int(end))
        return self

    # execution ------------------------------------------------------------
    def _rows(self) -> List[Dict[str, Any]]:
        return self.db.tables.setdefault(self.name, [])

    def _matches(self, row: Dict[str, Any]) -> bool:
        for item in self._filters:
            if item[0] == "__isnull__":
                if row.get(item[1]) is not None:
                    return False
            elif item[0] == "__notnull__":
                if row.get(item[1]) is None:
                    return False
            elif item[0] == "__in__":
                if row.get(item[1]) not in item[2]:
                    return False
            elif item[0] == "__neq__":
                if row.get(item[1]) == item[2]:
                    return False
            elif item[0] == "__lt__":
                value = row.get(item[1])
                if value is None or not (value < item[2]):
                    return False
            elif item[0] == "__gt__":
                value = row.get(item[1])
                if value is None or not (value > item[2]):
                    return False
            elif item[0] == "__lte__":
                value = row.get(item[1])
                if value is None or not (value <= item[2]):
                    return False
            elif item[0] == "__gte__":
                value = row.get(item[1])
                if value is None or not (value >= item[2]):
                    return False
            elif row.get(item[0]) != item[1]:
                return False
        return True

    def execute(self) -> _Result:
        if self._op == "select":
            rows = [r for r in self._rows() if self._matches(r)]
            if self._order is not None:
                col, desc = self._order
                try:
                    # None-safe: rows without the column keep insertion order.
                    rows = sorted(
                        rows,
                        key=lambda r: (r.get(col) is not None, r.get(col)),
                        reverse=desc,
                    )
                except TypeError:
                    pass  # unsortable mixed types — keep insertion order
            if self._range is not None:
                start, end = self._range
                rows = rows[start : end + 1]
            if self._limit is not None:
                rows = rows[: self._limit]
            return _Result([dict(r) for r in rows])

        if self._op == "insert":
            payloads = self._payload if isinstance(self._payload, list) else [self._payload]
            stored: List[Dict[str, Any]] = []
            for p in payloads:
                row = dict(p)
                row.setdefault("id", f"{self.name}-{next(self.db._ids)}")
                self._rows().append(row)
                stored.append(dict(row))
            self.db.inserted.setdefault(self.name, []).extend(stored)
            return _Result(stored)

        if self._op == "update":
            matched = []
            for r in self._rows():
                if self._matches(r):
                    r.update(self._payload)
                    matched.append(dict(r))
            self.db.updated.setdefault(self.name, []).append(dict(self._payload))
            return _Result(matched)

        if self._op == "delete":
            kept = [r for r in self._rows() if not self._matches(r)]
            removed = [dict(r) for r in self._rows() if self._matches(r)]
            self.db.tables[self.name] = kept
            return _Result(removed)

        if self._op == "upsert":
            payloads = self._payload if isinstance(self._payload, list) else [self._payload]
            conflict_cols = [c.strip() for c in (self._on_conflict or "").split(",") if c.strip()]
            stored = []
            for p in payloads:
                existing = None
                if conflict_cols:
                    for r in self._rows():
                        if all(r.get(c) == p.get(c) for c in conflict_cols):
                            existing = r
                            break
                if existing is not None:
                    existing.update(p)
                    stored.append(dict(existing))
                else:
                    row = dict(p)
                    row.setdefault("id", f"{self.name}-{next(self.db._ids)}")
                    self._rows().append(row)
                    stored.append(dict(row))
            return _Result(stored)

        return _Result([])


class _NotProxy:
    """Supports ``query.not_.is_(col, "null")`` -> keep rows where col is set."""

    def __init__(self, query: "_Query"):
        self._query = query

    def is_(self, col: str, _val: Any) -> "_Query":
        self._query._filters.append(("__notnull__", col))
        return self._query


class FakeSupabase:
    def __init__(self, tables: Optional[Dict[str, List[Dict[str, Any]]]] = None):
        self.tables: Dict[str, List[Dict[str, Any]]] = {
            k: [dict(r) for r in v] for k, v in (tables or {}).items()
        }
        self.inserted: Dict[str, List[Dict[str, Any]]] = {}
        self.updated: Dict[str, List[Dict[str, Any]]] = {}
        self._ids = itertools.count(1)

    def table(self, name: str) -> _Query:
        return _Query(self, name)
