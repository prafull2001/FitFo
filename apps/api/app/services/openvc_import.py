"""Import OpenVC CSV exports into the VC outreach pipeline via Apollo domain lookup."""

from __future__ import annotations

import csv
import io
import logging
import re
import time
from dataclasses import dataclass
from typing import Any, Optional
from urllib.parse import urlparse

from app.services.apollo_investors import (
    ApolloNotConfiguredError,
    DEFAULT_PERSON_SENIORITIES,
    DEFAULT_PERSON_TITLES,
    apollo_configured,
    enrich_person,
    search_people,
)
from app.services.vc_outreach import (
    SEGMENT_CREATOR,
    SEGMENT_MICRO,
    SEGMENT_WARM,
    _sanitize_email,
    classify_segment,
    load_contacts,
    merge_contacts,
)

_LOG = logging.getLogger(__name__)

_EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")
_CREATOR_TERMS = (
    "creator",
    "consumer",
    "marketplace",
    "b2c",
    "fitness",
    "wellness",
    "sports",
    "passion economy",
    "social commerce",
)
_WARM_TYPES = ("angel", "family office", "syndicate", "accelerator")


@dataclass
class OpenVCImportResult:
    funds_scanned: int = 0
    enriched: int = 0
    added: int = 0
    skipped_existing: int = 0
    skipped_no_domain: int = 0
    skipped_no_email: int = 0
    skipped_duplicate_fund: int = 0
    failed_enrich: int = 0
    dry_run: bool = True
    queued: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "funds_scanned": self.funds_scanned,
            "enriched": self.enriched,
            "added": self.added,
            "skipped_existing": self.skipped_existing,
            "skipped_no_domain": self.skipped_no_domain,
            "skipped_no_email": self.skipped_no_email,
            "skipped_duplicate_fund": self.skipped_duplicate_fund,
            "failed_enrich": self.failed_enrich,
            "dry_run": self.dry_run,
            "queued": self.queued,
        }


def domain_from_website(website: str) -> str:
    raw = str(website or "").strip()
    if not raw:
        return ""
    if not raw.startswith(("http://", "https://")):
        raw = f"https://{raw}"
    host = urlparse(raw).netloc.lower()
    if host.startswith("www."):
        host = host[4:]
    return host


def extract_embedded_email(text: str) -> str:
    for match in _EMAIL_RE.finditer(str(text or "")):
        clean = _sanitize_email(match.group(0))
        if clean:
            return clean
    return ""


def classify_openvc_segment(row: dict[str, str]) -> str:
    haystack = " ".join(
        [
            row.get("Investment thesis") or "",
            row.get("Investor type") or "",
            row.get("Stage of investment") or "",
            row.get("Investor name") or "",
        ]
    ).lower()
    investor_type = str(row.get("Investor type") or "").lower()
    if any(term in investor_type for term in _WARM_TYPES):
        return SEGMENT_WARM
    if any(term in haystack for term in _CREATOR_TERMS):
        return SEGMENT_CREATOR
    return SEGMENT_MICRO


def build_openvc_notes(row: dict[str, str]) -> str:
    parts = [
        "OpenVC import",
        f"HQ: {row.get('Global HQ') or '—'}",
        f"Cheque: {row.get('First cheque minimum') or '?'} – {row.get('First cheque maximum') or '?'}",
        f"Stages: {row.get('Stage of investment') or '—'}",
    ]
    thesis = str(row.get("Investment thesis") or "").strip()
    if thesis:
        parts.append(thesis[:1200])
    return " · ".join(parts)[:4000]


def parse_openvc_csv(csv_text: str) -> list[dict[str, str]]:
    reader = csv.DictReader(io.StringIO(csv_text))
    rows: list[dict[str, str]] = []
    for row in reader:
        if not isinstance(row, dict):
            continue
        name = str(row.get("Investor name") or row.get("Investor Name") or "").strip()
        if not name:
            continue
        rows.append({str(k): str(v or "") for k, v in row.items()})
    return rows


def _existing_fund_keys(contacts: list[dict[str, Any]]) -> set[str]:
    keys: set[str] = set()
    for contact in contacts:
        domain = domain_from_website(str(contact.get("fund_website") or ""))
        if domain:
            keys.add(domain)
        email = str(contact.get("email") or "")
        if "@" in email:
            keys.add(email.split("@", 1)[1])
        fund = str(contact.get("fund_name") or "").strip().lower()
        if fund:
            keys.add(f"fund:{fund}")
    return keys


def _accept_row(
    row: dict[str, Any],
    *,
    existing_emails: set[str],
) -> tuple[Optional[dict[str, Any]], str]:
    clean = _sanitize_email(str(row.get("email") or ""))
    if not clean:
        return None, "invalid"
    if clean in existing_emails:
        return None, "existing"
    return {**row, "email": clean}, "new"


def import_openvc_csv(
    csv_text: str,
    *,
    limit: int = 500,
    dry_run: bool = True,
    delay_sec: float = 0.35,
) -> OpenVCImportResult:
    """Match OpenVC funds to partner emails via Apollo org-domain search."""
    if not apollo_configured():
        raise ApolloNotConfiguredError("Set APOLLO_API_KEY to import OpenVC funds.")

    rows = parse_openvc_csv(csv_text)
    result = OpenVCImportResult(dry_run=dry_run)
    collected: list[dict[str, Any]] = []
    existing_emails = {row["email"] for row in load_contacts()}
    seen_funds = _existing_fund_keys(load_contacts())
    fund_cap = max(1, min(limit, len(rows)))

    for row in rows:
        if result.funds_scanned >= fund_cap:
            break
        result.funds_scanned += 1

        fund_name = str(row.get("Investor name") or "").strip()
        domain = domain_from_website(row.get("Website") or "")
        fund_key = domain or f"fund:{fund_name.lower()}"
        if fund_key in seen_funds:
            result.skipped_duplicate_fund += 1
            continue

        segment = classify_openvc_segment(row)
        notes = build_openvc_notes(row)
        embedded = extract_embedded_email(row.get("Investment thesis") or "")
        if embedded:
            lead = {
                "email": embedded,
                "first_name": "there",
                "investor_name": "",
                "fund_name": fund_name,
                "fund_website": row.get("Website") or "",
                "segment": segment,
                "status": "not_contacted",
                "notes": notes,
                "openvc_source": True,
            }
            accepted, status = _accept_row(lead, existing_emails=existing_emails)
            if status == "new" and accepted:
                existing_emails.add(accepted["email"])
                seen_funds.add(fund_key)
                collected.append(accepted)
                result.enriched += 1
            elif status == "existing":
                result.skipped_existing += 1
            continue

        if not domain:
            result.skipped_no_domain += 1
            continue

        try:
            data = search_people(
                organization_domains=[domain],
                organization_names=[fund_name],
                person_titles=DEFAULT_PERSON_TITLES,
                person_seniorities=DEFAULT_PERSON_SENIORITIES,
                global_search=True,
                per_page=10,
                page=1,
            )
        except Exception:
            _LOG.exception("OpenVC Apollo search failed domain=%s fund=%s", domain, fund_name)
            result.failed_enrich += 1
            continue

        matched = False
        for person in data.get("people") or []:
            if not person.get("has_email"):
                continue
            apollo_id = str(person.get("id") or "").strip()
            if not apollo_id:
                continue
            try:
                enriched = enrich_person(apollo_id)
            except Exception:
                _LOG.exception("OpenVC Apollo enrich failed id=%s", apollo_id)
                result.failed_enrich += 1
                continue
            if delay_sec > 0:
                time.sleep(delay_sec)
            if not enriched:
                continue
            enriched.pop("_raw", None)
            enriched["fund_name"] = fund_name or enriched.get("fund_name") or ""
            enriched["fund_website"] = row.get("Website") or enriched.get("fund_website") or ""
            enriched["segment"] = classify_segment(enriched) or segment
            enriched["notes"] = notes
            enriched["openvc_source"] = True
            enriched["status"] = "not_contacted"
            accepted, status = _accept_row(enriched, existing_emails=existing_emails)
            if status == "new" and accepted:
                existing_emails.add(accepted["email"])
                seen_funds.add(fund_key)
                collected.append(accepted)
                result.enriched += 1
                matched = True
                break
            if status == "existing":
                result.skipped_existing += 1
                matched = True
                break

        if not matched:
            result.skipped_no_email += 1

    if dry_run:
        merge_stats = merge_contacts(collected, persist=False)
    else:
        merge_stats = merge_contacts(collected, persist=True)
    result.added = int(merge_stats.get("added") or 0)
    return result
