"""Build the VC outreach lead list from Apollo.io (search + email lookup only)."""

from __future__ import annotations

import logging
import os
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

import httpx
from dotenv import load_dotenv

from app.services.vc_outreach import merge_contacts

_LOG = logging.getLogger(__name__)

_APOLLO_BASE = "https://api.apollo.io/api/v1"
_SEARCH_PATH = "/mixed_people/api_search"
_MATCH_PATH = "/people/match"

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
    failed_enrich: int = 0
    dry_run: bool = True
    sample: list[dict[str, str]] | None = None

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "searched": self.searched,
            "enriched": self.enriched,
            "added": self.added,
            "skipped_existing": self.skipped_existing,
            "skipped_no_email": self.skipped_no_email,
            "failed_enrich": self.failed_enrich,
            "dry_run": self.dry_run,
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


def import_investors_from_apollo(
    *,
    limit: int = 100,
    dry_run: bool = True,
    delay_sec: float = 0.35,
) -> ApolloImportResult:
    """Search Apollo for VC leads and append emails to the lead list."""
    result = ApolloImportResult(dry_run=dry_run)
    collected: list[dict[str, str]] = []
    page = 1
    per_page = min(100, max(limit, 25))

    while len(collected) < limit:
        data = search_people(page=page, per_page=per_page)
        people = data.get("people") or []
        if not people:
            break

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
            collected.append(row)

        pagination = data.get("pagination") or {}
        total_pages = int(pagination.get("total_pages") or 1)
        if page >= total_pages:
            break
        page += 1

    if dry_run:
        result.sample = collected[:10]
        merge_stats = merge_contacts(collected, persist=False)
    else:
        merge_stats = merge_contacts(collected, persist=True)

    result.added = int(merge_stats.get("added") or 0)
    result.skipped_existing = int(merge_stats.get("skipped") or 0)
    return result
