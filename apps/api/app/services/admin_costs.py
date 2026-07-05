"""Company operating costs for the admin dashboard."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any

from app.services.supabase_db import get_supabase

COST_CATEGORIES = (
    "infrastructure",
    "tooling",
    "marketing",
    "payroll",
    "legal",
    "payments",
    "other",
)

RECURRENCE_TYPES = ("one_time", "monthly", "annual")


def _month_start(day: date) -> date:
    return day.replace(day=1)


def _in_month(cost_date: str, month: date) -> bool:
    try:
        parsed = date.fromisoformat(cost_date)
    except ValueError:
        return False
    return parsed.year == month.year and parsed.month == month.month


def _in_year(cost_date: str, year: int) -> bool:
    try:
        parsed = date.fromisoformat(cost_date)
    except ValueError:
        return False
    return parsed.year == year


def _parse_date(value: str) -> date:
    return date.fromisoformat(value)


def _serialize_row(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "category": row["category"],
        "vendor": row.get("vendor"),
        "description": row["description"],
        "amount_cents": int(row["amount_cents"]),
        "currency": row.get("currency") or "usd",
        "cost_date": row["cost_date"],
        "recurrence": row.get("recurrence") or "one_time",
        "source": row.get("source") or "manual",
        "external_ref": row.get("external_ref"),
        "notes": row.get("notes"),
        "created_at": row.get("created_at"),
        "updated_at": row.get("updated_at"),
    }


def _estimated_monthly_burn_cents(rows: list[dict[str, Any]]) -> int:
    total = 0
    for row in rows:
        amount = int(row["amount_cents"])
        recurrence = row.get("recurrence") or "one_time"
        if recurrence == "monthly":
            total += amount
        elif recurrence == "annual":
            total += round(amount / 12)
    return total


def _sum_for_rows(rows: list[dict[str, Any]], predicate) -> int:
    return sum(int(row["amount_cents"]) for row in rows if predicate(row))


def list_company_costs() -> list[dict[str, Any]]:
    result = (
        get_supabase()
        .table("company_costs")
        .select("*")
        .order("cost_date", desc=True)
        .order("created_at", desc=True)
        .execute()
    )
    return [_serialize_row(row) for row in (result.data or [])]


def get_costs_overview() -> dict[str, Any]:
    rows_raw = (
        get_supabase()
        .table("company_costs")
        .select("*")
        .order("cost_date", desc=True)
        .order("created_at", desc=True)
        .execute()
        .data
        or []
    )
    rows = [_serialize_row(row) for row in rows_raw]

    today = date.today()
    month = _month_start(today)
    last_30_start = today - timedelta(days=30)

    mtd_cents = _sum_for_rows(rows, lambda row: _in_month(row["cost_date"], month))
    ytd_cents = _sum_for_rows(rows, lambda row: _in_year(row["cost_date"], today.year))
    last_30_cents = _sum_for_rows(
        rows,
        lambda row: _parse_date(row["cost_date"]) >= last_30_start,
    )
    estimated_monthly_burn_cents = _estimated_monthly_burn_cents(rows_raw)

    by_category: dict[str, int] = {category: 0 for category in COST_CATEGORIES}
    for row in rows:
        if _in_month(row["cost_date"], month):
            by_category[row["category"]] = by_category.get(row["category"], 0) + int(
                row["amount_cents"]
            )

    return {
        "totals": {
            "mtd_cents": mtd_cents,
            "last_30_cents": last_30_cents,
            "ytd_cents": ytd_cents,
            "estimated_monthly_burn_cents": estimated_monthly_burn_cents,
            "all_time_cents": sum(int(row["amount_cents"]) for row in rows),
        },
        "by_category_mtd": [
            {"category": category, "amount_cents": amount}
            for category, amount in by_category.items()
            if amount > 0
        ],
        "categories": list(COST_CATEGORIES),
        "recurrence_types": list(RECURRENCE_TYPES),
        "items": rows,
    }


def create_company_cost(payload: dict[str, Any]) -> dict[str, Any]:
    row = {
        "category": payload["category"],
        "vendor": (payload.get("vendor") or "").strip() or None,
        "description": payload["description"].strip(),
        "amount_cents": int(payload["amount_cents"]),
        "currency": (payload.get("currency") or "usd").lower(),
        "cost_date": payload["cost_date"],
        "recurrence": payload.get("recurrence") or "one_time",
        "source": payload.get("source") or "manual",
        "external_ref": (payload.get("external_ref") or "").strip() or None,
        "notes": (payload.get("notes") or "").strip() or None,
    }
    result = get_supabase().table("company_costs").insert(row).execute()
    created = (result.data or [None])[0]
    if not created:
        raise RuntimeError("Failed to create company cost")
    return _serialize_row(created)


def update_company_cost(cost_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    update: dict[str, Any] = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    for field in (
        "category",
        "vendor",
        "description",
        "amount_cents",
        "currency",
        "cost_date",
        "recurrence",
        "source",
        "external_ref",
        "notes",
    ):
        if field not in payload:
            continue
        value = payload[field]
        if field in {"vendor", "external_ref", "notes"}:
            update[field] = (value or "").strip() or None
        elif field == "description":
            update[field] = str(value).strip()
        elif field == "amount_cents":
            update[field] = int(value)
        elif field == "currency":
            update[field] = str(value or "usd").lower()
        else:
            update[field] = value

    result = (
        get_supabase()
        .table("company_costs")
        .update(update)
        .eq("id", cost_id)
        .execute()
    )
    updated = (result.data or [None])[0]
    if not updated:
        raise LookupError("Cost not found")
    return _serialize_row(updated)


def delete_company_cost(cost_id: str) -> None:
    result = get_supabase().table("company_costs").delete().eq("id", cost_id).execute()
    if not result.data:
        raise LookupError("Cost not found")
