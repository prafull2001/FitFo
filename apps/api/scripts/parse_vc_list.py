#!/usr/bin/env python3
"""One-off: parse Ramp VC PDF into apps/api/data/vc_investor_list.json."""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

DOMAIN_RE = re.compile(r"@([a-z0-9.-]+\.[a-z]{2,})", re.IGNORECASE)
CITED_EMAIL_RE = re.compile(
    r"\s([a-z0-9._%+-]{2,32}@[a-z0-9.-]+\.[a-z]{2,})\s*\[\d+\]",
    re.IGNORECASE,
)
_SKIP_DOMAINS = ("linkedin.com", "facebook.com", "twitter.com", "instagram.com")


def extract_text(pdf_path: Path) -> str:
    try:
        import pypdf

        reader = pypdf.PdfReader(str(pdf_path))
        return "\n".join(page.extract_text() or "" for page in reader.pages)
    except Exception:
        return pdf_path.read_bytes().decode("latin-9", errors="ignore")


def _clean_first_name(raw: str) -> str:
    name = raw.strip()
    if not name or len(name) > 24:
        return "there"
    return name


def _first_name_before(blob: str, at_pos: int) -> str:
    before = blob[max(0, at_pos - 100) : at_pos].strip()
    name_match = re.search(r"([A-Z][a-z]+(?:['\-][A-Z][a-z]+)?)\s*$", before)
    if name_match:
        return _clean_first_name(name_match.group(1))
    glued = re.search(r"([A-Z][a-z]+)$", before)
    if glued:
        return _clean_first_name(glued.group(1))
    return "there"


def parse_contacts(text: str) -> list[dict[str, str]]:
    contacts: list[dict[str, str]] = []
    seen: set[str] = set()
    blob = " ".join(text.split())

    for cited in CITED_EMAIL_RE.finditer(blob):
        email = cited.group(1).lower()
        domain = email.split("@", 1)[1]
        if any(skip in domain for skip in _SKIP_DOMAINS):
            continue
        if email in seen:
            continue
        seen.add(email)
        at_pos = cited.start(1)
        window = blob[max(0, at_pos - 220) : at_pos]
        fund_name = ""
        fund_matches = list(
            re.finditer(
                r"([A-Z0-9][A-Za-z0-9 &.\-]{1,40}?)(?:Venture Fund|Corporate VC|Family Office)",
                window,
            )
        )
        if fund_matches:
            candidate = fund_matches[-1].group(1).strip()
            candidate = re.sub(r"^\d{4}\s*", "", candidate).strip()
            if "column" not in candidate.lower() and len(candidate) <= 40:
                fund_name = candidate
        contacts.append(
            {
                "email": email,
                "first_name": _first_name_before(blob, at_pos),
                "investor_name": "",
                "fund_name": fund_name[:120],
            }
        )

    return contacts


def main() -> int:
    pdf_path = Path(
        sys.argv[1]
        if len(sys.argv) > 1
        else "/Users/arjunkulkarni/Downloads/Copy of VC List & Angel Email Database - VC List - Ramp's VC & Angel Email Databas.pdf"
    )
    out_path = Path(__file__).resolve().parents[1] / "data" / "vc_investor_list.json"
    text = extract_text(pdf_path)
    contacts = parse_contacts(text)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(contacts, indent=2), encoding="utf-8")
    print(f"Wrote {len(contacts)} contacts to {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
