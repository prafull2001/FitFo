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

from app.services.fitfo_investor_targets import (
    all_priority_search_jobs,
    foundersuite_saas_fund_search_jobs,
)
from app.services.vc_outreach import (
    SEGMENT_BRAND,
    SEGMENT_CREATOR,
    SEGMENT_MICRO,
    SEGMENT_WARM,
    SEGMENTS,
    _sanitize_email,
    classify_segment,
    load_contacts,
    merge_contacts,
)

_LOG = logging.getLogger(__name__)

_APOLLO_BASE = "https://api.apollo.io/api/v1"
_SEARCH_PATH = "/mixed_people/api_search"
_MATCH_PATH = "/people/match"
_DATA_DIR = Path(__file__).resolve().parents[2] / "data"
_CURSOR_PATH = _DATA_DIR / "apollo_lead_cursor.json"
# Every Apollo person we ever enriched, keyed by Apollo person id. Holds the
# full raw API payload so we never pay to enrich the same person twice.
_SEEN_PATH = _DATA_DIR / "apollo_seen_leads.json"
_MAX_PAGES_PER_RUN = 20
_MAX_PAGES_PREVIEW = 6
_MAX_PAGES_PER_PRIORITY_JOB = 2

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

# Brand-name fund domains to search people at directly (keywords won't find
# "brand-name"). Keep in sync-ish with vc_outreach._BRAND_FUND_DOMAINS.
_BRAND_SEARCH_DOMAINS = [
    "sequoiacap.com", "a16z.com", "accel.com", "benchmark.com", "lsvp.com",
    "foundersfund.com", "kleinerperkins.com", "greylock.com", "bvp.com",
    "indexventures.com", "generalcatalyst.com", "khoslaventures.com",
    "nea.com", "insightpartners.com", "gv.com", "crv.com", "battery.com",
    "redpoint.com", "menlovc.com", "firstround.com", "initialized.com",
    "craftventures.com", "thrivecap.com", "ivp.com", "felicis.com",
    "sparkcapital.com", "usv.com", "foundercollective.com",
    "lererhippeau.com", "forerunnerventures.com",
    # FitFo tier-1 / tier-2 strategic funds
    "nightventures.com", "slow.co", "slowventures.com", "creatorled.vc",
    "signalfire.com", "sevensevensix.com", "776.vc",
    "creator.ventures", "creatorventures.com",
]

# What to ask Apollo for, per segment.
SEGMENT_SEARCH_CONFIGS: dict[str, dict[str, Any]] = {
    SEGMENT_MICRO: {
        "person_titles": DEFAULT_PERSON_TITLES,
        "person_seniorities": DEFAULT_PERSON_SENIORITIES,
        "organization_keywords": [
            "pre-seed fund",
            "micro vc",
            "seed fund",
            "early stage venture",
        ],
    },
    SEGMENT_CREATOR: {
        "person_titles": DEFAULT_PERSON_TITLES,
        "person_seniorities": DEFAULT_PERSON_SENIORITIES,
        "organization_keywords": [
            "creator economy",
            "consumer internet",
            "consumer marketplace",
            "marketplace",
        ],
    },
    SEGMENT_WARM: {
        "person_titles": ["Angel Investor", "Founder", "Co-Founder", "Investor"],
        "person_seniorities": ["owner", "founder", "partner", "c_suite"],
        "organization_keywords": ["angel investing", "angel network", "startup studio"],
    },
    SEGMENT_BRAND: {
        "person_titles": DEFAULT_PERSON_TITLES,
        "person_seniorities": ["partner"],
        "organization_domains": _BRAND_SEARCH_DOMAINS,
    },
}
DEFAULT_SEGMENT = SEGMENT_MICRO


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
    cached: int = 0
    dry_run: bool = True
    queued: bool = False
    segment: str = DEFAULT_SEGMENT
    mode: str = "general"
    jobs_scanned: int = 0
    targets_requested: int = 0
    targets_matched: int = 0
    start_page: int = 1
    end_page: int = 1
    next_page: int = 1
    sample: list[dict[str, Any]] | None = None
    unmatched_targets: list[str] | None = None

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "searched": self.searched,
            "enriched": self.enriched,
            "added": self.added,
            "skipped_existing": self.skipped_existing,
            "skipped_no_email": self.skipped_no_email,
            "skipped_invalid": self.skipped_invalid,
            "failed_enrich": self.failed_enrich,
            "cached": self.cached,
            "dry_run": self.dry_run,
            "queued": self.queued,
            "segment": self.segment,
            "mode": self.mode,
            "jobs_scanned": self.jobs_scanned,
            "targets_requested": self.targets_requested,
            "targets_matched": self.targets_matched,
            "start_page": self.start_page,
            "end_page": self.end_page,
            "next_page": self.next_page,
        }
        if self.sample is not None:
            out["sample"] = self.sample
        if self.unmatched_targets is not None:
            out["unmatched_targets"] = self.unmatched_targets
        return out


@dataclass(frozen=True)
class NamedTarget:
    raw: str
    name: str
    first_name: str
    last_name: str
    company: str = ""
    title: str = ""


# Common employer aliases → Apollo domain hints for name search.
_COMPANY_DOMAIN_HINTS: dict[str, list[str]] = {
    "slow ventures": ["slow.co", "slowventures.com"],
    "slow creator": ["slow.co", "slowventures.com"],
    "slow": ["slow.co", "slowventures.com"],
    "night ventures": ["nightventures.com"],
    "signalfire": ["signalfire.com"],
    "signal fire": ["signalfire.com"],
    "seven seven six": ["sevensevensix.com", "776.vc"],
    "776": ["sevensevensix.com", "776.vc"],
    "776 fund": ["sevensevensix.com", "776.vc"],
    "forerunner": ["forerunnerventures.com"],
    "forerunner ventures": ["forerunnerventures.com"],
    "lerer hippeau": ["lererhippeau.com"],
    "creatorled": ["creatorled.vc"],
    "creator ventures": ["creator.ventures", "creatorventures.com"],
    "jurassic capital": ["jurassiccapital.com"],
    "upekkha": ["upekkha.io", "upekkha.in"],
    "upekkha ai saas fund": ["upekkha.io", "upekkha.in"],
    "lobby capital": ["lobby.vc"],
    "nava ventures": ["nava.vc"],
    "az-vc": ["azvc.com", "copperskycapital.com"],
    "copper sky capital": ["azvc.com", "copperskycapital.com"],
    "inception capital": ["inception.capital"],
    "provenance": ["provenanceconsumer.com"],
    "valor capital": ["valorcapital.hu"],
    "sound bioventures": ["soundbioventures.com"],
    "copper sky capital": ["azvc.com", "copperskycapital.com"],
    "hc9 ventures": ["hc9.vc", "hc9ventures.com"],
    "nava ventures": ["nava.vc"],
    "provenance": ["provenanceconsumer.com"],
    "rbf ventures": ["rbf.vc"],
    "pendulum holdings": ["pendulumholdings.com"],
    "tercera": ["tercera.io", "tercera.com"],
    "ncubate capital partners": ["ncubate.com", "ncubatecapital.com"],
    "greybird ventures": ["greybirdventures.com", "greybird.vc"],
    "xontogeny": ["xontogeny.com"],
    "ego death capital": ["egodeath.capital"],
    "valor capital ventures": ["valorcapital.hu"],
}


def parse_named_targets(text: str) -> list[NamedTarget]:
    """Parse pasted lines like 'Name | Company | Title' or 'Name, Company'."""
    targets: list[NamedTarget] = []
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        parts: list[str]
        if "|" in line:
            parts = [part.strip() for part in line.split("|")]
        elif "\t" in line:
            parts = [part.strip() for part in line.split("\t")]
        elif "," in line:
            parts = [part.strip() for part in line.split(",", 2)]
        elif " - " in line:
            parts = [part.strip() for part in line.split(" - ", 2)]
        else:
            parts = [line]
        name = parts[0].strip()
        if not name:
            continue
        company = parts[1].strip() if len(parts) > 1 else ""
        title = parts[2].strip() if len(parts) > 2 else ""
        name_parts = name.split(None, 1)
        targets.append(
            NamedTarget(
                raw=raw_line.strip(),
                name=name,
                first_name=name_parts[0],
                last_name=name_parts[1] if len(name_parts) > 1 else "",
                company=company,
                title=title,
            )
        )
    return targets


def _company_domains(company: str) -> list[str]:
    key = company.strip().lower()
    if not key:
        return []
    if key in _COMPANY_DOMAIN_HINTS:
        return list(_COMPANY_DOMAIN_HINTS[key])
    for hint, domains in _COMPANY_DOMAIN_HINTS.items():
        if hint in key or key in hint:
            return list(domains)
    return []


def _name_matches_target(person: dict[str, Any], target: NamedTarget) -> bool:
    first = str(person.get("first_name") or "").strip().lower()
    last = str(person.get("last_name") or "").strip().lower()
    full = str(person.get("name") or "").strip().lower()
    target_first = target.first_name.strip().lower()
    target_last = target.last_name.strip().lower()
    if first == target_first and (not target_last or last.startswith(target_last[:2])):
        return True
    if full == target.name.strip().lower():
        return True
    if target.name.strip().lower() in full:
        return True
    return False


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


def _load_cursor_file() -> dict[str, Any]:
    if not _CURSOR_PATH.is_file():
        return {}
    try:
        data = json.loads(_CURSOR_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return data
    except (json.JSONDecodeError, OSError):
        pass
    return {}


def load_search_cursor(segment: str = DEFAULT_SEGMENT) -> int:
    data = _load_cursor_file()
    segments = data.get("segments")
    try:
        if isinstance(segments, dict) and segment in segments:
            return max(1, int(segments[segment] or 1))
        # Legacy single-cursor file predates segments; it tracked the
        # default (micro/seed) scrape.
        if segment == DEFAULT_SEGMENT and "next_page" in data:
            return max(1, int(data.get("next_page") or 1))
    except (TypeError, ValueError):
        pass
    return 1


def save_search_cursor(next_page: int, segment: str = DEFAULT_SEGMENT) -> None:
    data = _load_cursor_file()
    segments = data.get("segments")
    if not isinstance(segments, dict):
        segments = {}
        legacy = data.get("next_page")
        if legacy:
            try:
                segments[DEFAULT_SEGMENT] = max(1, int(legacy))
            except (TypeError, ValueError):
                pass
    segments[segment] = max(1, next_page)
    _CURSOR_PATH.parent.mkdir(parents=True, exist_ok=True)
    _CURSOR_PATH.write_text(
        json.dumps({"segments": segments}, indent=2),
        encoding="utf-8",
    )


def load_seen_leads() -> dict[str, dict[str, Any]]:
    if not _SEEN_PATH.is_file():
        return {}
    try:
        data = json.loads(_SEEN_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return {str(k): v for k, v in data.items() if isinstance(v, dict)}
    except (json.JSONDecodeError, OSError):
        pass
    return {}


def save_seen_leads(seen: dict[str, dict[str, Any]]) -> None:
    _SEEN_PATH.parent.mkdir(parents=True, exist_ok=True)
    _SEEN_PATH.write_text(json.dumps(seen, indent=2), encoding="utf-8")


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
    organization_domains: Optional[list[str]] = None,
    organization_names: Optional[list[str]] = None,
    global_search: bool = False,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "person_titles": person_titles or DEFAULT_PERSON_TITLES,
        "person_seniorities": person_seniorities or DEFAULT_PERSON_SENIORITIES,
        "page": max(1, page),
        "per_page": min(max(1, per_page), 100),
    }
    if global_search:
        pass  # omit person_locations for international funds
    elif person_locations is not None:
        payload["person_locations"] = person_locations
    else:
        payload["person_locations"] = DEFAULT_PERSON_LOCATIONS
    if organization_domains:
        payload["q_organization_domains_list"] = organization_domains
    elif organization_names:
        payload["organization_names"] = [
            name.strip() for name in organization_names if name.strip()
        ]
    else:
        payload["q_organization_keyword_tags"] = (
            organization_keywords or DEFAULT_ORG_KEYWORDS
        )
    resp = httpx.post(
        f"{_APOLLO_BASE}{_SEARCH_PATH}",
        headers=_headers(),
        json=payload,
        timeout=30.0,
    )
    resp.raise_for_status()
    return resp.json()


def search_people_named(
    *,
    q_keywords: str,
    page: int = 1,
    per_page: int = 10,
    organization_names: Optional[list[str]] = None,
    organization_domains: Optional[list[str]] = None,
) -> dict[str, Any]:
    """Search Apollo by person name (and optional employer). No VC title filters."""
    payload: dict[str, Any] = {
        "q_keywords": q_keywords.strip(),
        "page": max(1, page),
        "per_page": min(max(1, per_page), 25),
    }
    if organization_names:
        payload["organization_names"] = [name.strip() for name in organization_names if name.strip()]
    if organization_domains:
        payload["q_organization_domains_list"] = organization_domains
    resp = httpx.post(
        f"{_APOLLO_BASE}{_SEARCH_PATH}",
        headers=_headers(),
        json=payload,
        timeout=30.0,
    )
    resp.raise_for_status()
    return resp.json()


def match_person_by_name(
    *,
    first_name: str,
    last_name: str = "",
    organization_name: str = "",
    organization_domains: Optional[list[str]] = None,
) -> Optional[dict[str, Any]]:
    """Look up one person by name (+ optional employer) via Apollo people/match."""
    body: dict[str, Any] = {}
    if first_name.strip():
        body["first_name"] = first_name.strip()
    if last_name.strip():
        body["last_name"] = last_name.strip()
    if organization_name.strip():
        body["organization_name"] = organization_name.strip()
    if organization_domains:
        body["domain"] = organization_domains[0]
    if not body:
        return None
    resp = httpx.post(
        f"{_APOLLO_BASE}{_MATCH_PATH}",
        headers=_headers(),
        json=body,
        params={"reveal_personal_emails": "true"},
        timeout=30.0,
    )
    if resp.status_code == 404:
        return None
    resp.raise_for_status()
    person = resp.json().get("person") or {}
    if not person.get("id"):
        return None
    return person


def _resolve_named_target(
    target: NamedTarget,
    *,
    seen: dict[str, dict[str, Any]],
    delay_sec: float,
) -> tuple[Optional[dict[str, Any]], bool]:
    """Return (lead row, seen_dirty). None row if no match."""
    seen_dirty = False
    domains = _company_domains(target.company)
    org_names = [target.company] if target.company else None

    matched: Optional[dict[str, Any]] = None
    try:
        matched = match_person_by_name(
            first_name=target.first_name,
            last_name=target.last_name,
            organization_name=target.company,
            organization_domains=domains or None,
        )
    except Exception:
        _LOG.exception("Apollo name match failed for %s", target.raw)

    if not matched:
        keywords = target.name
        if target.company:
            keywords = f"{target.name} {target.company}"
        try:
            data = search_people_named(
                q_keywords=keywords,
                organization_names=org_names,
                organization_domains=domains or None,
                per_page=10,
            )
        except Exception:
            _LOG.exception("Apollo name search failed for %s", target.raw)
            return None, seen_dirty
        people = data.get("people") or []
        for person in people:
            if _name_matches_target(person, target):
                matched = person
                break
        if not matched and people:
            matched = people[0]

    if not matched:
        return None, seen_dirty

    apollo_id = str(matched.get("id") or "").strip()
    if not apollo_id:
        return None, seen_dirty

    row: Optional[dict[str, Any]] = None
    cached = seen.get(apollo_id)
    if cached is not None and cached.get("email"):
        row = dict(cached)
    else:
        if matched.get("email"):
            row = _person_to_row(matched)
        else:
            if delay_sec > 0:
                time.sleep(delay_sec)
            try:
                row = enrich_person(apollo_id)
            except Exception:
                _LOG.exception("Apollo enrich failed for named target %s", target.raw)
                return None, seen_dirty
        if row:
            seen[apollo_id] = dict(row)
            seen_dirty = True

    if not row:
        return None, seen_dirty
    row.pop("_raw", None)
    if target.title and not row.get("title"):
        row["title"] = target.title
    row["search_target"] = target.raw
    row["search_query"] = target.name + (f" @ {target.company}" if target.company else "")
    if not row.get("segment"):
        row["segment"] = classify_segment(row) or SEGMENT_BRAND
    return row, seen_dirty


def import_named_targets(
    *,
    targets_text: str,
    dry_run: bool = True,
    delay_sec: float = 0.35,
    limit: int = 100,
) -> ApolloImportResult:
    """Find specific people by pasted name/company lines and add them to the list."""
    targets = parse_named_targets(targets_text)[: max(1, min(limit, 500))]
    result = ApolloImportResult(dry_run=dry_run, mode="named", segment="named")
    result.targets_requested = len(targets)
    collected: list[dict[str, Any]] = []
    rows_to_merge: list[dict[str, Any]] = []
    existing_emails = {row["email"] for row in load_contacts()}
    seen = load_seen_leads()
    seen_dirty = False
    unmatched: list[str] = []

    for target in targets:
        result.searched += 1
        row, target_seen_dirty = _resolve_named_target(
            target,
            seen=seen,
            delay_sec=delay_sec,
        )
        if target_seen_dirty:
            seen_dirty = True
        if not row:
            unmatched.append(target.raw)
            result.failed_enrich += 1
            continue
        result.enriched += 1
        result.targets_matched += 1
        accepted, status = _accept_lead_row(row, existing_emails=existing_emails)
        if status == "existing":
            result.skipped_existing += 1
            collected.append({**row, "email": _sanitize_email(row.get("email", ""))})
            continue
        if status == "invalid":
            result.skipped_invalid += 1
            unmatched.append(target.raw)
            continue
        existing_emails.add(accepted["email"])
        rows_to_merge.append(accepted)
        collected.append(accepted)
        if delay_sec > 0:
            time.sleep(delay_sec)

    if seen_dirty:
        save_seen_leads(seen)

    if dry_run:
        result.sample = collected[:20]
        merge_stats = merge_contacts(rows_to_merge, persist=False)
    else:
        merge_stats = merge_contacts(rows_to_merge, persist=True)

    result.added = int(merge_stats.get("added") or 0)
    if unmatched:
        result.unmatched_targets = unmatched
    return result


def _person_to_row(person: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Flatten an Apollo person payload into a lead row (None if no email)."""
    email = str(person.get("email") or "").strip().lower()
    if not email:
        return None
    org = person.get("organization") or {}
    keywords = org.get("keywords") or []
    if not isinstance(keywords, list):
        keywords = []
    return {
        "email": email,
        "first_name": str(person.get("first_name") or "there").strip() or "there",
        "last_name": str(person.get("last_name") or "").strip(),
        "investor_name": str(person.get("name") or "").strip(),
        "title": str(person.get("title") or "").strip(),
        "headline": str(person.get("headline") or "").strip(),
        "seniority": str(person.get("seniority") or "").strip(),
        "linkedin_url": str(person.get("linkedin_url") or "").strip(),
        "twitter_url": str(person.get("twitter_url") or "").strip(),
        "city": str(person.get("city") or "").strip(),
        "state": str(person.get("state") or "").strip(),
        "country": str(person.get("country") or "").strip(),
        "photo_url": str(person.get("photo_url") or "").strip(),
        "fund_name": str(org.get("name") or "").strip(),
        "fund_website": str(org.get("website_url") or "").strip(),
        "fund_linkedin": str(org.get("linkedin_url") or "").strip(),
        "fund_industry": str(org.get("industry") or "").strip(),
        "fund_size": org.get("estimated_num_employees"),
        "fund_founded_year": org.get("founded_year"),
        "fund_keywords": [str(k).strip() for k in keywords if str(k).strip()],
    }


def enrich_person(apollo_id: str) -> Optional[dict[str, Any]]:
    """Fetch everything Apollo has on the person. Returns None if no email."""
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
    row = _person_to_row(person)
    if row is None:
        return None
    # Keep the untouched Apollo payload so nothing is ever lost.
    row["_raw"] = person
    return row


def _accept_lead_row(
    row: dict[str, Any],
    *,
    existing_emails: set[str],
) -> tuple[Optional[dict[str, Any]], str]:
    """Return (row, status) where status is new|existing|invalid."""
    clean = _sanitize_email(row.get("email", ""))
    if not clean:
        return None, "invalid"
    if clean in existing_emails:
        return None, "existing"
    return {**row, "email": clean}, "new"


def _search_kwargs_from_config(search_config: dict[str, Any]) -> dict[str, Any]:
    kwargs: dict[str, Any] = {
        "person_titles": search_config.get("person_titles") or DEFAULT_PERSON_TITLES,
        "person_seniorities": search_config.get("person_seniorities")
        or DEFAULT_PERSON_SENIORITIES,
    }
    if search_config.get("organization_domains"):
        kwargs["organization_domains"] = search_config["organization_domains"]
    else:
        kwargs["organization_keywords"] = (
            search_config.get("organization_keywords") or DEFAULT_ORG_KEYWORDS
        )
    return kwargs


def _process_people_page(
    *,
    people: list[dict[str, Any]],
    result: ApolloImportResult,
    collected: list[dict[str, Any]],
    existing_emails: set[str],
    seen: dict[str, dict[str, Any]],
    seen_dirty: bool,
    limit: int,
    delay_sec: float,
    row_tags: Optional[dict[str, Any]] = None,
    default_segment: str = DEFAULT_SEGMENT,
) -> tuple[bool, bool]:
    """Process one Apollo search page. Returns (seen_dirty, page_finished)."""
    page_finished = True
    for person in people:
        if len(collected) >= limit:
            page_finished = False
            break
        result.searched += 1
        if not person.get("has_email"):
            result.skipped_no_email += 1
            continue
        apollo_id = str(person.get("id") or "").strip()
        if not apollo_id:
            result.failed_enrich += 1
            continue

        cached = seen.get(apollo_id)
        if cached is not None:
            result.cached += 1
            row = dict(cached) if cached.get("email") else None
        else:
            try:
                row = enrich_person(apollo_id)
            except Exception:
                _LOG.exception("Apollo enrich failed for %s", apollo_id)
                result.failed_enrich += 1
                continue
            if delay_sec > 0:
                time.sleep(delay_sec)
            seen[apollo_id] = dict(row) if row else {"email": None}
            seen_dirty = True

        if not row:
            result.failed_enrich += 1
            continue
        row.pop("_raw", None)
        if row_tags:
            row.update(row_tags)
        if not row.get("segment"):
            # Classification from the person's own data beats the scrape
            # segment (e.g. a brand-name partner found via keyword search).
            row["segment"] = classify_segment(row) or default_segment
        result.enriched += 1
        accepted, status = _accept_lead_row(row, existing_emails=existing_emails)
        if status == "existing":
            result.skipped_existing += 1
            continue
        if status == "invalid":
            result.skipped_invalid += 1
            continue
        existing_emails.add(accepted["email"])
        collected.append(accepted)
    return seen_dirty, page_finished


def run_apollo_import(
    *,
    limit: int,
    dry_run: bool,
    mode: str,
    segment: str,
    targets: Optional[str] = None,
) -> ApolloImportResult:
    """Run one Apollo import job (used synchronously for preview and in background)."""
    if mode == "named":
        if not (targets or "").strip():
            raise ValueError("targets_required")
        return import_named_targets(
            targets_text=targets or "",
            dry_run=dry_run,
            limit=limit,
        )
    if mode == "priority":
        return import_fitfo_priority_targets(limit=limit, dry_run=dry_run)
    if mode == "saas_funds":
        return import_foundersuite_saas_funds(limit=limit, dry_run=dry_run)
    return import_investors_from_apollo(
        limit=limit,
        dry_run=dry_run,
        segment=segment,
    )


def import_investors_from_apollo(
    *,
    limit: int = 100,
    dry_run: bool = True,
    segment: str = DEFAULT_SEGMENT,
    delay_sec: float = 0.35,
) -> ApolloImportResult:
    """Search Apollo for VC leads in one segment and append them to the list."""
    if segment not in SEGMENTS:
        segment = DEFAULT_SEGMENT
    search_config = SEGMENT_SEARCH_CONFIGS[segment]
    result = ApolloImportResult(dry_run=dry_run, segment=segment)
    collected: list[dict[str, Any]] = []
    existing_emails = {row["email"] for row in load_contacts()}
    seen = load_seen_leads()
    seen_dirty = False
    page = load_search_cursor(segment)
    result.start_page = page
    per_page = min(100, max(limit, 25))
    pages_scanned = 0
    last_page = page
    saw_people = False
    last_page_finished = True
    max_pages = _MAX_PAGES_PREVIEW if dry_run else _MAX_PAGES_PER_RUN
    effective_delay = 0.15 if dry_run else delay_sec

    search_kwargs = _search_kwargs_from_config(search_config)

    while len(collected) < limit and pages_scanned < max_pages:
        data = search_people(page=page, per_page=per_page, **search_kwargs)
        people = data.get("people") or []
        if not people:
            break

        saw_people = True
        last_page = page
        pages_scanned += 1
        seen_dirty, last_page_finished = _process_people_page(
            people=people,
            result=result,
            collected=collected,
            existing_emails=existing_emails,
            seen=seen,
            seen_dirty=seen_dirty,
            limit=limit,
            delay_sec=effective_delay,
            default_segment=segment,
        )

        pagination = data.get("pagination") or {}
        try:
            total_pages = int(pagination.get("total_pages") or 0)
        except (TypeError, ValueError):
            total_pages = 0
        if len(collected) >= limit:
            break
        if total_pages and page >= total_pages:
            break
        # No pagination info from Apollo: a short page means we hit the end;
        # a full page means there is probably more, so keep going.
        if not total_pages and len(people) < per_page:
            break
        page += 1

    if not saw_people:
        result.end_page = result.start_page
        result.next_page = result.start_page
    else:
        result.end_page = last_page
        # A page we stopped in the middle of gets re-scanned next run; the
        # seen cache makes that free.
        result.next_page = last_page + 1 if last_page_finished else last_page

    if seen_dirty:
        save_seen_leads(seen)

    if dry_run:
        result.sample = collected[:10]
        merge_stats = merge_contacts(collected, persist=False)
    else:
        merge_stats = merge_contacts(collected, persist=True)
        # Only real imports advance the cursor, so preview and import see the
        # same people. Re-previewing is cheap thanks to the seen cache.
        save_search_cursor(result.next_page, segment)

    result.added = int(merge_stats.get("added") or 0)
    return result


def _import_fund_search_jobs(
    *,
    jobs: list[dict[str, Any]],
    limit: int,
    dry_run: bool,
    mode: str,
    segment: str,
    delay_sec: float = 0.35,
) -> ApolloImportResult:
    """Search Apollo by org domain/name for each fund job and merge leads."""
    result = ApolloImportResult(dry_run=dry_run, mode=mode, segment=segment)
    collected: list[dict[str, Any]] = []
    existing_emails = {row["email"] for row in load_contacts()}
    seen = load_seen_leads()
    seen_dirty = False

    for job in jobs:
        if len(collected) >= limit:
            break
        result.jobs_scanned += 1
        row_tags = {
            "fitfo_target_label": job["label"],
            "fitfo_target_tier": job["tier"],
            "fitfo_target_kind": job["kind"],
            "segment": SEGMENT_BRAND if job["kind"] == "fund" else SEGMENT_WARM,
        }
        domains = job.get("domains") or []
        org_names = job.get("organization_names") or []
        global_search = bool(job.get("global_search"))
        page = 1
        while len(collected) < limit and page <= _MAX_PAGES_PER_PRIORITY_JOB:
            search_kwargs: dict[str, Any] = {
                "page": page,
                "per_page": 25,
                "person_titles": job["person_titles"],
                "person_seniorities": job["person_seniorities"],
                "global_search": global_search,
            }
            if domains:
                search_kwargs["organization_domains"] = domains
            elif org_names:
                search_kwargs["organization_names"] = org_names
            data = search_people(**search_kwargs)
            people = data.get("people") or []
            if not people and domains and org_names:
                data = search_people(
                    page=page,
                    per_page=25,
                    person_titles=job["person_titles"],
                    person_seniorities=job["person_seniorities"],
                    organization_names=org_names,
                    global_search=global_search,
                )
                people = data.get("people") or []
            if not people:
                break
            seen_dirty, page_finished = _process_people_page(
                people=people,
                result=result,
                collected=collected,
                existing_emails=existing_emails,
                seen=seen,
                seen_dirty=seen_dirty,
                limit=limit,
                delay_sec=delay_sec,
                row_tags=row_tags,
            )
            if len(collected) >= limit or not page_finished:
                break
            pagination = data.get("pagination") or {}
            try:
                total_pages = int(pagination.get("total_pages") or 0)
            except (TypeError, ValueError):
                total_pages = 0
            if total_pages and page >= total_pages:
                break
            if not total_pages and len(people) < 25:
                break
            page += 1

    if seen_dirty:
        save_seen_leads(seen)

    if dry_run:
        result.sample = collected[:10]
        merge_stats = merge_contacts(collected, persist=False)
    else:
        merge_stats = merge_contacts(collected, persist=True)

    result.added = int(merge_stats.get("added") or 0)
    return result


def import_fitfo_priority_targets(
    *,
    limit: int = 100,
    dry_run: bool = True,
    delay_sec: float = 0.35,
) -> ApolloImportResult:
    """Scrape tier-1/2 funds and strategic operator angels for FitFo."""
    return _import_fund_search_jobs(
        jobs=all_priority_search_jobs(),
        limit=limit,
        dry_run=dry_run,
        mode="priority",
        segment="priority",
        delay_sec=delay_sec,
    )


def import_foundersuite_saas_funds(
    *,
    limit: int = 100,
    dry_run: bool = True,
    delay_sec: float = 0.35,
) -> ApolloImportResult:
    """Scrape everyone at Foundersuite enterprise/SaaS fund matches (17 firms)."""
    return _import_fund_search_jobs(
        jobs=foundersuite_saas_fund_search_jobs(),
        limit=limit,
        dry_run=dry_run,
        mode="saas_funds",
        segment="saas_funds",
        delay_sec=delay_sec,
    )
