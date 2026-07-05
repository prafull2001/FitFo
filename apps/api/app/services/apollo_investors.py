"""Build the VC outreach lead list from Apollo.io (search + email lookup only)."""

from __future__ import annotations

import json
import logging
import os
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

import httpx
from dotenv import load_dotenv

from app.services.vc_outreach import _sanitize_email, load_contacts, merge_contacts

_LOG = logging.getLogger(__name__)

_APOLLO_BASE = "https://api.apollo.io/api/v1"
_SEARCH_PATH = "/mixed_people/api_search"
_MATCH_PATH = "/people/match"
_CURSOR_PATH = Path(__file__).resolve().parents[2] / "data" / "apollo_lead_cursor.json"
_MAX_PAGES_PER_RUN = 20

DEFAULT_PERSON_TITLES = [
    "Partner",
    "General Partner",
    "Managing Partner",
    "Principal",
    "Investor",
    "Managing Director",
]
DEFAULT_PERSON_SENIORITIES = ["partner", "c_suite", "vp", "director"]
DEFAULT_ORG_KEYWORDS = ["venture capital", "seed fund", "early stage venture"]
DEFAULT_PERSON_LOCATIONS = ["United States"]


class ApolloNotConfiguredError(RuntimeError):
    """Raised when APOLLO_API_KEY is missing."""


@dataclass
class ApolloImportResult:
    searched: int = 0
    enriched: int = 0
    added: int = 0
    skipped_existing: int = 0
    skipped_no_email: int = 0
    skipped_invalid: int = 0
    failed_enrich: int = 0
    dry_run: bool = True
    start_page: int = 1
    end_page: int = 1
    next_page: int = 1
    sample: list[dict[str, str]] | None = None

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "searched": self.searched,
            "enriched": self.enriched,
            "added": self.added,
            "skipped_existing": self.skipped_existing,
            "skipped_no_email": self.skipped_no_email,
            "skipped_invalid": self.skipped_invalid,
            "failed_enrich": self.failed_enrich,
            "dry_run": self.dry_run,
            "start_page": self.start_page,
            "end_page": self.end_page,
            "next_page": self.next_page,
        }
        if self.sample is not None:
            out["sample"] = self.sample
        return out


def _load_env_if_missing() -> None:
    if (os.environ.get("APOLLO_API_KEY") or "").strip():
        return
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)


def _api_key() -> str:
    _load_env_if_missing()
    key = (os.environ.get("APOLLO_API_KEY") or "").strip()
    if not key:
        raise ApolloNotConfiguredError("Set APOLLO_API_KEY to import from Apollo.")
    return key


def apollo_configured() -> bool:
    try:
        _api_key()
        return True
    except ApolloNotConfiguredError:
        return False


def load_search_cursor() -> int:
    if not _CURSOR_PATH.is_file():
        return 1
    try:
        data = json.loads(_CURSOR_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            page = int(data.get("next_page") or 1)
            return max(1, page)
    except (json.JSONDecodeError, OSError, TypeError, ValueError):
        pass
    return 1


def save_search_cursor(next_page: int) -> None:
    _CURSOR_PATH.parent.mkdir(parents=True, exist_ok=True)
    _CURSOR_PATH.write_text(
        json.dumps({"next_page": max(1, next_page)}, indent=2),
        encoding="utf-8",
    )


def _headers() -> dict[str, str]:
    return {
        "Content-Type": "application/json",
        "Cache-Control": "no-cache",
        "accept": "application/json",
        "x-api-key": _api_key(),
    }


def search_people(
    *,
    page: int = 1,
    per_page: int = 25,
    person_titles: Optional[list[str]] = None,
    person_seniorities: Optional[list[str]] = None,
    organization_keywords: Optional[list[str]] = None,
    person_locations: Optional[list[str]] = None,
) -> dict[str, Any]:
    payload = {
        "person_titles": person_titles or DEFAULT_PERSON_TITLES,
        "person_seniorities": person_seniorities or DEFAULT_PERSON_SENIORITIES,
        "q_organization_keyword_tags": organization_keywords or DEFAULT_ORG_KEYWORDS,
        "person_locations": person_locations or DEFAULT_PERSON_LOCATIONS,
        "page": max(1, page),
        "per_page": min(max(1, per_page), 100),
    }
    resp = httpx.post(
        f"{_APOLLO_BASE}{_SEARCH_PATH}",
        headers=_headers(),
        json=payload,
        timeout=30.0,
    )
    resp.raise_for_status()
    return resp.json()


def enrich_person(apollo_id: str) -> Optional[dict[str, str]]:
    resp = httpx.post(
        f"{_APOLLO_BASE}{_MATCH_PATH}",
        headers=_headers(),
        params={"id": apollo_id},
        timeout=30.0,
    )
    if resp.status_code == 404:
        return None
    resp.raise_for_status()
    person = resp.json().get("person") or {}
    email = str(person.get("email") or "").strip().lower()
    if not email:
        return None
    org = person.get("organization") or {}
    return {
        "email": email,
        "first_name": str(person.get("first_name") or "there").strip() or "there",
        "investor_name": str(person.get("name") or "").strip(),
        "fund_name": str(org.get("name") or "").strip(),
    }


def _accept_lead_row(
    row: dict[str, str],
    *,
    existing_emails: set[str],
) -> tuple[Optional[dict[str, str]], str]:
    """Return (row, status) where status is new|existing|invalid."""
    clean = _sanitize_email(row.get("email", ""))
    if not clean:
        return None, "invalid"
    if clean in existing_emails:
        return None, "existing"
    return {**row, "email": clean}, "new"


def import_investors_from_apollo(
    *,
    limit: int = 100,
    dry_run: bool = True,
    delay_sec: float = 0.35,
) -> ApolloImportResult:
    """Search Apollo for VC leads and append emails to the lead list."""
    result = ApolloImportResult(dry_run=dry_run)
    collected: list[dict[str, str]] = []
    existing_emails = {row["email"] for row in load_contacts()}
    page = load_search_cursor()
    result.start_page = page
    per_page = min(100, max(limit, 25))
    pages_scanned = 0
    last_page = page

    while len(collected) < limit and pages_scanned < _MAX_PAGES_PER_RUN:
        data = search_people(page=page, per_page=per_page)
        people = data.get("people") or []
        if not people:
            break

        page_new = 0
        for person in people:
            if len(collected) >= limit:
                break
            result.searched += 1
            if not person.get("has_email"):
                result.skipped_no_email += 1
                continue
            apollo_id = str(person.get("id") or "").strip()
            if not apollo_id:
                result.failed_enrich += 1
                continue
            try:
                row = enrich_person(apollo_id)
            except Exception:
                _LOG.exception("Apollo enrich failed for %s", apollo_id)
                result.failed_enrich += 1
                continue
            if delay_sec > 0:
                time.sleep(delay_sec)
            if not row:
                result.failed_enrich += 1
                continue
            result.enriched += 1
            accepted, status = _accept_lead_row(row, existing_emails=existing_emails)
            if status == "existing":
                result.skipped_existing += 1
                continue
            if status == "invalid":
                result.skipped_invalid += 1
                continue
            collected.append(accepted)
            page_new += 1

        last_page = page
        pages_scanned += 1

        pagination = data.get("pagination") or {}
        total_pages = int(pagination.get("total_pages") or 1)
        if len(collected) >= limit:
            break
        # Skip duplicate-only pages and keep searching for fresh leads.
        if page_new == 0 and page < total_pages:
            page += 1
            continue
        if page >= total_pages:
            break
        page += 1

    result.end_page = last_page
    result.next_page = last_page + 1

    if dry_run:
        result.sample = collected[:10]
        merge_stats = merge_contacts(collected, persist=False)
    else:
        merge_stats = merge_contacts(collected, persist=True)

    # Always advance past pages we scanned so preview/import don't re-fetch the same people.
    save_search_cursor(result.next_page)

    result.added = int(merge_stats.get("added") or 0)
    return result
