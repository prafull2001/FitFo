"""An in-memory fake of the Supabase client, sized for the marketing engine.

Follows the conventions of ``tests/coaching_fakes.py`` (plain dicts in a
per-table list, a chained query builder, ``.execute()`` returning an object
with ``.data``) but extends it with the operators and guarantees the
marketing engine actually relies on:

  * every filter method ``marketing_db.page_rows``/``fetch_one``/``count_rows``
    dispatch by name (``eq``, ``neq``, ``gt``, ``gte``, ``lt``, ``lte``,
    ``in_``, ``is_``), plus ``ilike``/``or_`` for the contact search box.
  * ``select(cols, count="exact")`` populates ``.count`` on the result,
    independent of any ``.limit``/``.range`` applied to the same query.
  * **Unique constraints raise.** ``marketing_engine._claim`` and
    ``marketing_contacts.upsert_contact`` both branch on the literal string
    "duplicate key" in the exception text to tell "somebody already has this
    slot" apart from "the database fell over" — a fake that let a second
    ``insert`` through silently would make the idempotency tests pass while
    the real unique index (see 235_marketing_engine.sql) would have rejected
    the write. The constraints enforced here are exactly the ones that
    protect a send from going out twice or a lead from being double-booked:
    ``marketing_sends(enrollment_id, step_id)`` (partial: real sends only,
    ``is_test = false``), ``marketing_enrollments(campaign_id, contact_id)``,
    ``marketing_campaigns(lower(key))``, ``marketing_contacts(lower(email))``
    and ``marketing_contacts(phone)`` (both partial: a null identifier never
    collides with another null), and
    ``marketing_campaign_steps(campaign_id, step_index)``.

Usage:
    fake = FakeSupabase()
    patch_supabase(monkeypatch, fake)
    fake.seed("marketing_campaigns", [{...}])
    ...
    fake.rows("marketing_sends")   # assert on what actually got written
"""

from __future__ import annotations

import copy
import importlib
import re
import uuid
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from app.services import marketing_db as mdb

# ---------------------------------------------------------------------------
# Column defaults, one place per table so a seeded row only has to specify
# what the test actually cares about — everything else behaves the way a
# freshly-migrated row would (see the sql/235-237 defaults these mirror).
# ---------------------------------------------------------------------------

def _now_iso() -> str:
    # Looked up lazily (not captured at import time) so a test that freezes
    # marketing_db.utc_now/utc_now_iso via monkeypatch gets consistent
    # timestamps between its own assertions and whatever the fake stamps rows
    # with — both read the same (possibly patched) module attribute.
    return mdb.utc_now_iso()


def _new_id() -> str:
    return str(uuid.uuid4())


TABLE_DEFAULTS: Dict[str, Dict[str, Any]] = {
    "marketing_campaigns": {
        "status": "draft",
        "channel": "email",
        "kind": "journey",
        "timezone": "America/New_York",
        "send_hour_local": 14,
        "send_minute_local": 0,
        "quiet_start_hour": 8,
        "quiet_end_hour": 21,
        "send_weekdays": [1, 2, 3, 4, 5, 6, 7],
        "default_delay_days": 1,
        "send_anchor": "local_time",
        "daily_send_cap": 0,
        "throttle_per_sec": 0,
        "auto_enroll": True,
        "auto_enroll_sources": [],
        "exclude_customers": True,
        "stop_on_conversion": True,
        "settings": {},
        "schedule_mode": "sequence",
        "email_gap_hours": 24,
        "sms_gap_hours": 60,
        "daily_budget_usd": 0,
        "max_messages_per_contact": 0,
        "chain_on_statuses": ["completed"],
    },
    "marketing_campaign_steps": {
        "status": "enabled",
        "channel": "email",
        "blocks": [],
        "sms_message_type": "auto",
        "sms_media_urls": [],
        "promo_mode": "none",
        "discount_scope": "first_month",
        "audience_filter": "all",
        "weight": 1,
        "cooldown_days": 45,
    },
    "marketing_contacts": {
        "email_status": "subscribed",
        "sms_status": "unknown",
        "attributes": {},
        "tags": [],
        "source": "manual",
    },
    "marketing_lists": {
        "auto_sources": [],
    },
    "marketing_list_members": {
        "status": "active",
        "added_at": _now_iso,
    },
    "marketing_enrollments": {
        "status": "active",
        "step_cursor": 0,
        "messages_sent": 0,
        "unsubscribe_token": _new_id,
        "enrolled_at": _now_iso,
    },
    "marketing_sends": {
        "status": "claimed",
        "is_test": False,
        "open_count": 0,
        "click_count": 0,
        "claimed_at": _now_iso,
    },
    "marketing_daily_usage": {
        "messages": 0,
        "segments": 0,
        "cost_usd": 0,
    },
    "marketing_country_rates": {
        "enabled": False,
    },
    "marketing_test_recipients": {},
    "marketing_settings": {
        "value": {},
    },
}


def _lower(value: Any) -> Optional[str]:
    return str(value).lower() if value is not None else None


def _identity(value: Any) -> Any:
    return value


# (table, unique columns, applicability predicate, per-column normalizer)
# The predicate is what makes an index "partial" — e.g. a null email never
# collides with another null email, and a test send (is_test=True) is exempt
# from the claim-before-send lock entirely.
UNIQUE_CONSTRAINTS: List[
    Tuple[str, Tuple[str, ...], Callable[[Dict[str, Any]], bool], Dict[str, Callable[[Any], Any]]]
] = [
    ("marketing_campaigns", ("key",), lambda r: True, {"key": _lower}),
    ("marketing_campaign_steps", ("campaign_id", "step_index"), lambda r: True, {}),
    ("marketing_contacts", ("email",), lambda r: r.get("email") is not None, {"email": _lower}),
    ("marketing_contacts", ("phone",), lambda r: r.get("phone") is not None, {}),
    ("marketing_enrollments", ("campaign_id", "contact_id"), lambda r: True, {}),
    (
        "marketing_sends",
        ("enrollment_id", "step_id"),
        lambda r: r.get("enrollment_id") is not None
        and r.get("step_id") is not None
        and not r.get("is_test", False),
        {},
    ),
]


def _norm_cmp(value: Any) -> Any:
    """Best-effort normalisation for ordering/range comparisons.

    Timestamps in this codebase are ISO-8601 strings, and ``isoformat()``
    drops the microsecond field when it is zero — two otherwise-equal-order
    timestamps can then be different-length strings, which breaks a naive
    lexical comparison. Parsing through ``marketing_db.parse_utc`` compares
    them as what they are (instants), not as strings.
    """
    if isinstance(value, str):
        parsed = mdb.parse_utc(value)
        if parsed is not None:
            return parsed
    return value


def _like_to_regex(pattern: str) -> "re.Pattern[str]":
    out: List[str] = []
    for ch in pattern:
        if ch == "%":
            out.append(".*")
        elif ch == "_":
            out.append(".")
        else:
            out.append(re.escape(ch))
    return re.compile("".join(out), re.IGNORECASE | re.DOTALL)


class _Result:
    def __init__(self, data: Any, count: Optional[int] = None):
        self.data = data
        self.count = count


class _Query:
    def __init__(self, db: "FakeSupabase", name: str):
        self.db = db
        self.name = name
        self._op = "select"
        self._payload: Any = None
        self._on_conflict: Optional[str] = None
        self._ignore_duplicates = False
        self._count_mode: Optional[str] = None
        self._filters: List[Callable[[Dict[str, Any]], bool]] = []
        self._order: Optional[Tuple[str, bool]] = None
        self._limit: Optional[int] = None
        self._range: Optional[Tuple[int, int]] = None

    # -- builders ------------------------------------------------------

    def select(self, *_cols: Any, count: Optional[str] = None) -> "_Query":
        # `.update(...).select(...)` (request the affected rows back) must not
        # clobber the pending write op — only a bare `.select()` sets it.
        if self._op == "select":
            self._op = "select"
        self._count_mode = count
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

    def upsert(
        self, payload: Any, on_conflict: Optional[str] = None, ignore_duplicates: bool = False
    ) -> "_Query":
        self._op = "upsert"
        self._payload = payload
        self._on_conflict = on_conflict
        self._ignore_duplicates = ignore_duplicates
        return self

    # -- filters ---------------------------------------------------------

    def eq(self, col: str, val: Any) -> "_Query":
        self._filters.append(lambda r, c=col, v=val: r.get(c) == v)
        return self

    def neq(self, col: str, val: Any) -> "_Query":
        self._filters.append(lambda r, c=col, v=val: r.get(c) != v)
        return self

    def gt(self, col: str, val: Any) -> "_Query":
        self._filters.append(lambda r, c=col, v=val: self._ordered(r.get(c), v) and _norm_cmp(r.get(c)) > _norm_cmp(v))
        return self

    def gte(self, col: str, val: Any) -> "_Query":
        self._filters.append(lambda r, c=col, v=val: self._ordered(r.get(c), v) and _norm_cmp(r.get(c)) >= _norm_cmp(v))
        return self

    def lt(self, col: str, val: Any) -> "_Query":
        self._filters.append(lambda r, c=col, v=val: self._ordered(r.get(c), v) and _norm_cmp(r.get(c)) < _norm_cmp(v))
        return self

    def lte(self, col: str, val: Any) -> "_Query":
        self._filters.append(lambda r, c=col, v=val: self._ordered(r.get(c), v) and _norm_cmp(r.get(c)) <= _norm_cmp(v))
        return self

    @staticmethod
    def _ordered(a: Any, b: Any) -> bool:
        # SQL semantics: comparing against NULL is never true.
        return a is not None and b is not None

    def in_(self, col: str, vals: Sequence[Any]) -> "_Query":
        wanted = list(vals)
        self._filters.append(lambda r, c=col, v=wanted: r.get(c) in v)
        return self

    def is_(self, col: str, val: Any = "null") -> "_Query":
        if val in (None, "null"):
            self._filters.append(lambda r, c=col: r.get(c) is None)
        else:
            self._filters.append(lambda r, c=col, v=val: r.get(c) == v)
        return self

    def ilike(self, col: str, pattern: str) -> "_Query":
        rx = _like_to_regex(pattern)
        self._filters.append(lambda r, c=col, rx=rx: bool(rx.fullmatch(str(r.get(c) or ""))))
        return self

    def or_(self, expr: str) -> "_Query":
        """Parses the subset PostgREST ``or=`` strings this codebase emits:
        ``"col.ilike.%term%,col2.ilike.%term%"``. Split on the first two dots
        only, so a value containing '.' (an email address) is not mangled.
        """
        predicates: List[Callable[[Dict[str, Any]], bool]] = []
        for clause in expr.split(","):
            clause = clause.strip()
            if not clause:
                continue
            col, op, value = clause.split(".", 2)
            if op == "ilike":
                rx = _like_to_regex(value)
                predicates.append(lambda r, c=col, rx=rx: bool(rx.fullmatch(str(r.get(c) or ""))))
            elif op == "eq":
                predicates.append(lambda r, c=col, v=value: str(r.get(c)) == v)
            else:  # pragma: no cover - extend as new or_() shapes appear
                raise NotImplementedError(f"FakeSupabase.or_ does not support operator {op!r}")
        self._filters.append(lambda r, preds=predicates: any(p(r) for p in preds))
        return self

    def order(self, col: str = "", *, desc: bool = False, **_k: Any) -> "_Query":
        if col:
            self._order = (col, bool(desc))
        return self

    def limit(self, n: int) -> "_Query":
        self._limit = n
        return self

    def range(self, start: int, end: int) -> "_Query":
        self._range = (int(start), int(end))
        return self

    # -- execution ---------------------------------------------------------

    def _rows(self) -> List[Dict[str, Any]]:
        return self.db.tables.setdefault(self.name, [])

    def _matches(self, row: Dict[str, Any]) -> bool:
        return all(pred(row) for pred in self._filters)

    def execute(self) -> _Result:
        if self._op == "select":
            rows = [r for r in self._rows() if self._matches(r)]
            total = len(rows)
            if self._order is not None:
                col, desc = self._order
                try:
                    rows = sorted(
                        rows,
                        key=lambda r: (r.get(col) is not None, _norm_cmp(r.get(col))),
                        reverse=desc,
                    )
                except TypeError:
                    pass  # unsortable mixed types across rows — keep insertion order
            if self._range is not None:
                start, end = self._range
                rows = rows[start : end + 1]
            if self._limit is not None:
                rows = rows[: self._limit]
            result = _Result([dict(r) for r in rows])
            if self._count_mode:
                result.count = total
            return result

        if self._op == "insert":
            payloads = self._payload if isinstance(self._payload, list) else [self._payload]
            stored: List[Dict[str, Any]] = []
            for payload in payloads:
                row = self.db._prepare_row(self.name, dict(payload))
                self.db._check_unique(self.name, row, self._rows())
                self._rows().append(row)
                stored.append(dict(row))
            return _Result(stored)

        if self._op == "update":
            matched: List[Dict[str, Any]] = []
            for row in self._rows():
                if self._matches(row):
                    row.update(self._payload)
                    matched.append(dict(row))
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
            for payload in payloads:
                existing = None
                if conflict_cols:
                    for row in self._rows():
                        if all(row.get(c) == payload.get(c) for c in conflict_cols):
                            existing = row
                            break
                if existing is not None:
                    # ignore_duplicates=True == Postgres "on conflict do
                    # nothing" — enroll_contacts relies on this to make
                    # re-enrolling an already-enrolled contact a no-op rather
                    # than resetting their progress.
                    if not self._ignore_duplicates:
                        existing.update(payload)
                        existing["updated_at"] = mdb.utc_now_iso()
                    stored.append(dict(existing))
                else:
                    row = self.db._prepare_row(self.name, dict(payload))
                    self.db._check_unique(self.name, row, self._rows())
                    self._rows().append(row)
                    stored.append(dict(row))
            return _Result(stored)

        return _Result([])  # pragma: no cover - unreachable, no other op is ever set


class FakeSupabase:
    """In-memory stand-in for the Supabase client, one list of dicts per table."""

    def __init__(self) -> None:
        self.tables: Dict[str, List[Dict[str, Any]]] = {}

    def table(self, name: str) -> _Query:
        return _Query(self, name)

    # -- test helpers ------------------------------------------------------

    def seed(self, table: str, rows: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """Insert rows as if they already existed before the test started.

        Runs the same default-filling and unique-constraint checks as a real
        ``.insert()`` — a test that seeds two contacts with the same email is
        a bug in the test, and should fail loudly rather than silently
        duplicate.
        """
        bucket = self.tables.setdefault(table, [])
        for raw in rows:
            row = self._prepare_row(table, dict(raw))
            self._check_unique(table, row, bucket)
            bucket.append(row)
        return [dict(r) for r in bucket]

    def rows(self, table: str) -> List[Dict[str, Any]]:
        return [dict(r) for r in self.tables.get(table, [])]

    def clear(self) -> None:
        self.tables.clear()

    # -- internals -----------------------------------------------------

    def _prepare_row(self, table: str, row: Dict[str, Any]) -> Dict[str, Any]:
        for column, default in TABLE_DEFAULTS.get(table, {}).items():
            if column not in row:
                row[column] = default() if callable(default) else copy.deepcopy(default)
        row.setdefault("id", _new_id())
        now_iso = mdb.utc_now_iso()
        row.setdefault("created_at", now_iso)
        row.setdefault("updated_at", now_iso)
        return row

    def _check_unique(
        self, table: str, candidate: Dict[str, Any], existing_rows: Sequence[Dict[str, Any]]
    ) -> None:
        for tbl, columns, predicate, normalize in UNIQUE_CONSTRAINTS:
            if tbl != table or not predicate(candidate):
                continue
            candidate_key = tuple(normalize.get(c, _identity)(candidate.get(c)) for c in columns)
            for other in existing_rows:
                if other is candidate or other.get("id") == candidate.get("id"):
                    continue
                if not predicate(other):
                    continue
                other_key = tuple(normalize.get(c, _identity)(other.get(c)) for c in columns)
                if other_key == candidate_key:
                    raise ValueError(
                        "duplicate key value violates unique constraint "
                        f'"{table}_{"_".join(columns)}_uidx" (23505): {table}{columns} = {candidate_key}'
                    )


# ---------------------------------------------------------------------------
# Patch wiring
# ---------------------------------------------------------------------------

# Every module that does `from app.services.supabase_db import get_supabase`
# binds its OWN name to the function object at import time — patching
# marketing_db.get_supabase alone leaves every one of these still pointed at
# the real client. app.services.campaigns and app.services.sms_marketing are
# not marketing_*.py, but unsubscribe_by_token reaches them transitively via
# marketing_contacts.mark_unsubscribed's writes to the shared opt-out tables,
# so they need the same patch or that path silently hits the real database.
_PATCH_TARGETS: Tuple[str, ...] = (
    "app.services.supabase_db",
    "app.services.marketing_db",
    "app.services.marketing_engine",
    "app.services.marketing_campaigns",
    "app.services.marketing_contacts",
    "app.services.marketing_pricing",
    "app.services.marketing_tracking",
    "app.services.marketing_inbound",
    "app.services.marketing_analytics",
    "app.services.campaigns",
    "app.services.sms_marketing",
)


def patch_supabase(monkeypatch: Any, fake: FakeSupabase) -> None:
    """Point every module's ``get_supabase`` binding at ``fake``.

    ``app.routers.admin_marketing`` needs no entry here: it does
    ``from app.services.supabase_db import get_supabase`` *inside* the
    request handler, so it re-resolves the attribute on
    ``app.services.supabase_db`` on every call and picks up the patch above
    automatically.
    """
    for module_name in _PATCH_TARGETS:
        module = importlib.import_module(module_name)
        if hasattr(module, "get_supabase"):
            monkeypatch.setattr(module, "get_supabase", lambda: fake)
