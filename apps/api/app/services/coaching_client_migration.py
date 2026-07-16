"""Spreadsheet-to-FitFo client migration (P0: roster import).

Flow: a coach uploads a CSV/XLSX roster → we parse headers + rows, propose
column mappings (deterministic aliases first, LLM fallback for unknown
headers) → the coach confirms mappings → rows are normalized + validated
(email/phone format, in-file and roster duplicates) → commit creates
unclaimed ``coaching_clients`` rows (``profile_id`` null) → invites mint
claim codes on ``coaching_entitlements`` and email them, so clients redeem
through the existing in-app claim flow (``/coaching/client/claim``) which
adopts the ghost roster row.

PDF uploads (client workbooks / intake docs, e.g. a "Week 1-12" coaching
template) take a different parse path: pypdf extracts the text, an LLM pulls
out per-client profile fields, and the result feeds the same job pipeline as
a pre-mapped table — so review, import, and invites are identical.

Everything is synchronous: roster spreadsheets are small (hundreds of rows),
matching the precedent set by ``csv_workout_import``.
"""

from __future__ import annotations

import csv
import hashlib
import io
import logging
import re
import secrets
from typing import Any, Dict, List, Optional, Tuple

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

MAX_FILE_BYTES = 20 * 1024 * 1024
# Designed workbooks (embedded fonts/images) run bigger than spreadsheets.
# Only extracted text feeds the LLM (truncated to _PDF_MAX_CHARS), so a big
# cap costs little beyond the upload itself.
MAX_PDF_BYTES = 50 * 1024 * 1024
MAX_ROWS = 2000

_CLAIM_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class MigrationError(ValueError):
    """User-visible migration failure (bad file, bad state, etc.)."""


# ── Canonical FitFo fields ──────────────────────────────────────────────

# field -> (label, aliases). Aliases are normalized (lowercase, alphanumerics
# only) before lookup so "Client Email" matches "clientemail".
FIELD_DEFS: Dict[str, Tuple[str, List[str]]] = {
    "name": (
        "Client name",
        ["name", "clientname", "fullname", "client", "athlete", "member"],
    ),
    "first_name": ("First name", ["firstname", "first", "fname", "givenname"]),
    "last_name": ("Last name", ["lastname", "last", "lname", "surname", "familyname"]),
    "email": ("Email", ["email", "emailaddress", "clientemail", "mail", "e-mail"]),
    "phone": (
        "Phone",
        ["phone", "phonenumber", "mobile", "cell", "cellphone", "number", "contact"],
    ),
    "goal": (
        "Goals",
        ["goal", "goals", "primarygoal", "fitnessgoal", "objective", "target"],
    ),
    "injuries": (
        "Injuries / limitations",
        ["injuries", "injury", "limitations", "restrictions", "painpoints", "issues"],
    ),
    "experience_level": (
        "Experience level",
        ["experience", "experiencelevel", "level", "trainingage", "traininglevel"],
    ),
    "weight_lbs": (
        "Current weight (lbs)",
        ["weight", "bodyweight", "currentweight", "weightlbs", "weightlb"],
    ),
    "height_in": ("Height (in)", ["height", "heightin", "heightinches"]),
    "age": ("Age", ["age", "clientage"]),
    "timezone": ("Timezone", ["timezone", "tz", "timezonename"]),
    "instagram_handle": ("Instagram", ["instagram", "ig", "ighandle", "insta"]),
    "coach_notes": (
        "Private coach notes",
        ["notes", "coachnotes", "note", "comments", "remarks", "privatenotes"],
    ),
}

SKIP_FIELD = "skip"


def _normalize_header(header: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (header or "").strip().lower())


_ALIAS_LOOKUP: Dict[str, str] = {}
for _field, (_label, _aliases) in FIELD_DEFS.items():
    # The label itself always resolves (PDF extraction uses labels as headers).
    _ALIAS_LOOKUP.setdefault(_normalize_header(_label), _field)
    for _alias in _aliases:
        _ALIAS_LOOKUP.setdefault(_normalize_header(_alias), _field)


# ── Parsing ─────────────────────────────────────────────────────────────


def _decode_csv_bytes(raw: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "utf-16", "latin-1"):
        try:
            return raw.decode(encoding)
        except (UnicodeDecodeError, ValueError):
            continue
    raise MigrationError("Could not read this file as text. Export it as CSV and retry.")


def _parse_csv(raw: bytes) -> Tuple[List[str], List[Dict[str, str]], str]:
    text = _decode_csv_bytes(raw)
    reader = csv.reader(io.StringIO(text))
    table = [row for row in reader]
    return _rows_from_table(table, sheet_name="Sheet 1")


def _parse_xlsx(raw: bytes) -> Tuple[List[str], List[Dict[str, str]], str]:
    try:
        from openpyxl import load_workbook
    except ImportError as exc:  # pragma: no cover - dependency declared in requirements
        raise MigrationError(
            "Excel support is not available on the server. Upload a CSV instead."
        ) from exc

    try:
        workbook = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    except Exception as exc:
        raise MigrationError("Could not open this Excel file. Re-export it and retry.") from exc

    # Pick the sheet with the most data — rosters are usually the main tab.
    best: Optional[Tuple[str, List[List[str]]]] = None
    for sheet in workbook.worksheets:
        table: List[List[str]] = []
        for row in sheet.iter_rows(max_row=MAX_ROWS + 20, values_only=True):
            table.append(["" if cell is None else str(cell).strip() for cell in row])
        filled = sum(1 for r in table if any(v for v in r))
        if best is None or filled > sum(1 for r in best[1] if any(v for v in r)):
            best = (sheet.title, table)
    workbook.close()

    if not best:
        raise MigrationError("No sheets with data found in this file.")
    headers, rows, _ = _rows_from_table(best[1], sheet_name=best[0])
    return headers, rows, best[0]


def _rows_from_table(
    table: List[List[str]], *, sheet_name: str
) -> Tuple[List[str], List[Dict[str, str]], str]:
    # First row with 2+ non-empty cells is the header row.
    header_idx = next(
        (i for i, row in enumerate(table) if sum(1 for v in row if str(v).strip()) >= 2),
        None,
    )
    if header_idx is None:
        raise MigrationError("Could not find a header row in this file.")

    headers = [str(h or "").strip() for h in table[header_idx]]
    # Drop trailing unnamed columns.
    while headers and not headers[-1]:
        headers.pop()
    headers = [h or f"Column {i + 1}" for i, h in enumerate(headers)]
    if not headers:
        raise MigrationError("No columns found in this file.")

    rows: List[Dict[str, str]] = []
    for raw_row in table[header_idx + 1 :]:
        values = [str(v or "").strip() for v in raw_row[: len(headers)]]
        if not any(values):
            continue
        rows.append(dict(zip(headers, values + [""] * (len(headers) - len(values)))))
        if len(rows) >= MAX_ROWS:
            break

    if not rows:
        raise MigrationError("No client rows found under the header row.")
    return headers, rows, sheet_name


def parse_spreadsheet(
    raw: bytes, *, filename: str
) -> Tuple[List[str], List[Dict[str, str]], str, str]:
    """Returns (headers, rows, sheet_name, source_type)."""
    lower = (filename or "").lower()
    if lower.endswith(".pdf"):
        if len(raw) > MAX_PDF_BYTES:
            raise MigrationError("PDF is too large (max 50 MB).")
        headers, rows = _parse_pdf(raw)
        return headers, rows, "PDF", "pdf"
    if len(raw) > MAX_FILE_BYTES:
        raise MigrationError("File is too large (max 20 MB). Split it and retry.")
    if lower.endswith((".xlsx", ".xlsm")):
        headers, rows, sheet = _parse_xlsx(raw)
        return headers, rows, sheet, "xlsx"
    headers, rows, sheet = _parse_csv(raw)
    return headers, rows, sheet, "csv"


# ── PDF parsing (client workbooks / intake docs) ────────────────────────

# Coaching-template PDFs (e.g. an "Apex"-style Week 1-12 client workbook) are
# usually one client's profile spread across many pages, not a roster table.
# We extract the text with pypdf and let the LLM pull out one row per client.

_PDF_MAX_CHARS = 60_000
_PDF_MAX_CLIENTS = 100

_PDF_EXTRACT_PROMPT = """You extract client profiles from a fitness coach's PDF document so they can be imported into FitFo (a coaching platform).

The PDF is usually a coaching workbook or intake document: one client's profile, goals, nutrition targets, check-in trackers, and reference material spread across many pages. It may also cover several clients.

Return JSON: {"clients": [{...}]} — one object per distinct client found. Allowed keys per client (omit keys you cannot support with the document):
- name: full name
- email: email address
- phone: phone number
- goal: their fitness goal(s), including any goal date, in their words where possible
- injuries: injuries or physical limitations
- experience_level: training experience (e.g. beginner / intermediate / advanced)
- weight_lbs: current body weight in pounds (number)
- height_in: height in inches (number)
- age: age in years (number)
- timezone: timezone if stated
- instagram_handle: Instagram handle if stated
- coach_notes: everything else useful for the coach — nutrition targets (calories/macros), supplement notes, check-in cadence, schedule, motivation notes. Keep it under 1500 characters.

Rules:
- Only extract what the document actually states. Never invent values, especially emails and phone numbers.
- Ignore generic reference/education pages (vitamin tables, food lists) — they are template filler, not client data.
- If the same client appears on many pages, merge into ONE object.
- If no client can be identified at all, return {"clients": []}.
"""


def _ai_extract_clients_from_pdf_text(text: str) -> List[Dict[str, Any]]:
    """One-shot LLM extraction: PDF text → canonical client dicts."""
    import asyncio

    from app.services import llm_json

    async def _run() -> Dict[str, Any]:
        return await llm_json.chat_json(
            _PDF_EXTRACT_PROMPT,
            {"document_text": text},
            label="client_migration_pdf",
            temperature=0.1,
            max_tokens=4000,
        )

    try:
        result = asyncio.run(_run())
    except RuntimeError as exc:
        # Already inside an event loop — endpoints call this from a threadpool.
        raise MigrationError("PDF import could not run right now. Try again.") from exc
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("client migration PDF extraction failed")
        raise MigrationError("Couldn't read client details from this PDF. Try again.") from exc

    clients: List[Dict[str, Any]] = []
    for item in (result.get("clients") or [])[:_PDF_MAX_CLIENTS]:
        if not isinstance(item, dict):
            continue
        clean: Dict[str, Any] = {}
        for field in FIELD_DEFS:
            value = item.get(field)
            if value is None or isinstance(value, (list, dict)):
                continue
            text_value = str(value).strip()
            if text_value:
                clean[field] = text_value[:2000]
        if clean:
            clients.append(clean)
    return clients


def _parse_pdf(raw: bytes) -> Tuple[List[str], List[Dict[str, str]]]:
    """PDF → (headers, rows) shaped like a spreadsheet, using field labels as
    headers so the standard alias mapping resolves them automatically."""
    from app.services.document_workout import DocumentWorkoutError, extract_text_from_pdf

    try:
        text = extract_text_from_pdf(raw, max_chars=_PDF_MAX_CHARS)
    except DocumentWorkoutError as exc:
        raise MigrationError(str(exc)) from exc
    if not text.strip():
        raise MigrationError(
            "This PDF has no selectable text (it may be a scan). "
            "Export a text-based PDF or use a CSV instead."
        )

    clients = _ai_extract_clients_from_pdf_text(text[:_PDF_MAX_CHARS])
    if not clients:
        raise MigrationError(
            "Couldn't find any client details in this PDF. "
            "Make sure it contains the client's profile (name, goals, stats)."
        )

    present = [field for field in FIELD_DEFS if any(field in c for c in clients)]
    headers = [FIELD_DEFS[field][0] for field in present]
    rows = [
        {FIELD_DEFS[field][0]: str(client.get(field) or "") for field in present}
        for client in clients
    ]
    return headers, rows


# ── Mapping (deterministic + AI fallback) ───────────────────────────────


def propose_mappings(
    headers: List[str], rows: List[Dict[str, str]]
) -> List[Dict[str, Any]]:
    """Alias matching first; unknown headers go to the LLM in one batch."""
    proposals: List[Dict[str, Any]] = []
    taken: set[str] = set()
    unknown: List[str] = []

    for header in headers:
        field = _ALIAS_LOOKUP.get(_normalize_header(header))
        if field and field not in taken:
            taken.add(field)
            proposals.append(
                {"source_column": header, "field": field, "confidence": 1.0, "via": "alias"}
            )
        else:
            unknown.append(header)
            proposals.append(
                {"source_column": header, "field": SKIP_FIELD, "confidence": 0.0, "via": "none"}
            )

    if unknown:
        ai = _ai_map_headers(unknown, rows, exclude=taken)
        for proposal in proposals:
            suggestion = ai.get(proposal["source_column"])
            if suggestion and proposal["field"] == SKIP_FIELD:
                proposal.update(
                    {
                        "field": suggestion["field"],
                        "confidence": suggestion["confidence"],
                        "via": "ai",
                    }
                )
    return proposals


def _ai_map_headers(
    headers: List[str], rows: List[Dict[str, str]], *, exclude: set[str]
) -> Dict[str, Dict[str, Any]]:
    """One-shot LLM column mapping for headers aliases couldn't resolve."""
    import asyncio

    from app.services import llm_json

    candidates = {
        field: label for field, (label, _a) in FIELD_DEFS.items() if field not in exclude
    }
    if not candidates or not headers:
        return {}

    samples = {
        header: [row.get(header, "") for row in rows[:5] if row.get(header)][:5]
        for header in headers
    }
    payload = {
        "columns": [{"header": h, "sample_values": samples.get(h, [])} for h in headers],
        "fitfo_fields": candidates,
    }
    system = (
        "You map spreadsheet columns from a fitness coach's client roster to FitFo fields. "
        'Respond with JSON: {"mappings": [{"header": str, "field": str, "confidence": 0-1}]}. '
        'Use field "skip" when no FitFo field fits. Never map two headers to the same field; '
        "keep the better match and skip the other."
    )

    async def _run() -> Dict[str, Any]:
        return await llm_json.chat_json(system, payload, label="client_migration_mapping")

    try:
        result = asyncio.run(_run())
    except RuntimeError:
        # Already inside an event loop (FastAPI async context) — caller should
        # use the async path; degrade to no AI suggestions.
        return {}
    except Exception:
        _LOG.exception("client migration AI mapping failed")
        return {}

    out: Dict[str, Dict[str, Any]] = {}
    seen_fields: set[str] = set(exclude)
    for item in result.get("mappings") or []:
        if not isinstance(item, dict):
            continue
        header = str(item.get("header") or "")
        field = str(item.get("field") or SKIP_FIELD)
        if header not in headers or field == SKIP_FIELD or field not in FIELD_DEFS:
            continue
        if field in seen_fields:
            continue
        seen_fields.add(field)
        try:
            confidence = max(0.0, min(1.0, float(item.get("confidence") or 0.5)))
        except (TypeError, ValueError):
            confidence = 0.5
        out[header] = {"field": field, "confidence": confidence}
    return out


# ── Normalization + validation ──────────────────────────────────────────


def _normalize_phone(value: str) -> Optional[str]:
    digits = re.sub(r"[^\d+]", "", value or "")
    if not digits:
        return None
    try:
        import phonenumbers

        parsed = phonenumbers.parse(digits, "US")
        if phonenumbers.is_valid_number(parsed):
            return phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164)
    except Exception:
        pass
    return digits if len(re.sub(r"\D", "", digits)) >= 7 else None


def _to_float(value: str) -> Optional[float]:
    match = re.search(r"-?\d+(\.\d+)?", value or "")
    try:
        return float(match.group(0)) if match else None
    except ValueError:
        return None


def normalize_row(
    raw: Dict[str, str], mappings: Dict[str, str]
) -> Tuple[Dict[str, Any], List[Dict[str, str]]]:
    """Apply confirmed mappings to one raw row → canonical client dict + issues."""
    data: Dict[str, Any] = {}
    issues: List[Dict[str, str]] = []

    for source_column, field in mappings.items():
        if field == SKIP_FIELD or field not in FIELD_DEFS:
            continue
        value = str(raw.get(source_column) or "").strip()
        if not value:
            continue
        if field == "email":
            email = value.lower()
            if not _EMAIL_RE.match(email):
                issues.append({"level": "warning", "message": f"Invalid email: {value}"})
            else:
                data["email"] = email
        elif field == "phone":
            phone = _normalize_phone(value)
            if phone:
                data["phone"] = phone
            else:
                issues.append({"level": "warning", "message": f"Invalid phone: {value}"})
        elif field in ("weight_lbs", "height_in", "age"):
            number = _to_float(value)
            if number is not None:
                data[field] = int(number) if field == "age" else number
        else:
            data[field] = value

    name = str(data.get("name") or "").strip()
    if not name:
        name = " ".join(
            part
            for part in [
                str(data.get("first_name") or "").strip(),
                str(data.get("last_name") or "").strip(),
            ]
            if part
        )
    if name:
        data["name"] = name

    if not data.get("name") and not data.get("email"):
        issues.append({"level": "error", "message": "Row has no name or email — cannot import."})
    elif not data.get("email"):
        issues.append(
            {"level": "warning", "message": "No email — client can't be invited automatically."}
        )
    return data, issues


def _existing_roster_by_email(coach_id: str) -> Dict[str, Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, email, name, profile_id, status")
        .eq("coach_id", coach_id)
        .limit(5000)
        .execute()
        .data
        or []
    )
    return {str(r.get("email") or "").strip().lower(): r for r in rows if r.get("email")}


def validate_rows(
    job_rows: List[Dict[str, Any]], mappings: Dict[str, str], *, coach_id: str
) -> List[Dict[str, Any]]:
    """Re-normalize + validate every row. Returns update payloads per row id."""
    roster = _existing_roster_by_email(coach_id)
    seen_emails: Dict[str, int] = {}
    updates: List[Dict[str, Any]] = []

    for row in job_rows:
        normalized, issues = normalize_row(row.get("raw") or {}, mappings)
        status = "ready"
        duplicate_client_id: Optional[str] = None

        email = str(normalized.get("email") or "")
        if email:
            first_row = seen_emails.get(email)
            if first_row is not None:
                issues.append(
                    {
                        "level": "error",
                        "message": f"Duplicate of row {first_row} in this file (same email).",
                    }
                )
            else:
                seen_emails[email] = row.get("row_number") or 0
            existing = roster.get(email)
            if existing:
                duplicate_client_id = str(existing.get("id"))
                issues.append(
                    {
                        "level": "duplicate",
                        "message": (
                            f"Already on your roster as “{existing.get('name') or email}”"
                            + (" (linked to app account)" if existing.get("profile_id") else "")
                            + " — will be skipped."
                        ),
                    }
                )

        levels = {issue["level"] for issue in issues}
        if "duplicate" in levels:
            status = "duplicate"
        elif "error" in levels:
            status = "error"
        elif "warning" in levels:
            status = "warning"

        # Rows already imported keep their terminal state (idempotent re-validate).
        if row.get("client_id"):
            status = "imported"

        updates.append(
            {
                "id": row["id"],
                "normalized": normalized,
                "validation_status": status,
                "issues": issues,
                "duplicate_client_id": duplicate_client_id,
            }
        )
    return updates


# ── Job persistence helpers ─────────────────────────────────────────────


def _counts(rows: List[Dict[str, Any]]) -> Dict[str, int]:
    def count(status: str) -> int:
        return sum(1 for r in rows if r.get("validation_status") == status)

    return {
        "total_rows": len(rows),
        "ready_rows": count("ready"),
        "warning_rows": count("warning"),
        "error_rows": count("error"),
        "duplicate_rows": count("duplicate"),
        "imported_rows": count("imported"),
    }


def create_migration_job(
    coach_id: str, *, raw: bytes, filename: str
) -> Dict[str, Any]:
    headers, rows, sheet_name, source_type = parse_spreadsheet(raw, filename=filename)
    proposals = propose_mappings(headers, rows)
    supa = get_coaching_supabase()

    job_payload = {
        "coach_id": coach_id,
        "status": "awaiting_mapping",
        "source_type": source_type,
        "original_filename": (filename or "").strip()[:200] or None,
        "checksum": hashlib.sha256(raw).hexdigest(),
        "sheet_name": sheet_name,
        "headers": headers,
        "proposed_mappings": proposals,
        "mappings": {
            p["source_column"]: p["field"] for p in proposals if p["field"] != SKIP_FIELD
        },
        "total_rows": len(rows),
    }
    inserted = supa.table("coaching_migration_jobs").insert(job_payload).execute().data or []
    if not inserted:
        raise MigrationError("Could not start the import. Try again.")
    job = inserted[0]

    row_payloads = [
        {"job_id": job["id"], "row_number": i + 1, "raw": raw_row}
        for i, raw_row in enumerate(rows)
    ]
    for start in range(0, len(row_payloads), 500):
        supa.table("coaching_migration_rows").insert(row_payloads[start : start + 500]).execute()

    if source_type == "pdf":
        # PDF headers are canonical FitFo labels, so the mapping is already
        # exact — validate immediately and let the wizard jump to review.
        return save_mappings_and_validate(coach_id, str(job["id"]), job_payload["mappings"])

    return get_migration_job(coach_id, str(job["id"]))


def get_migration_job(coach_id: str, job_id: str) -> Dict[str, Any]:
    supa = get_coaching_supabase()
    jobs = (
        supa.table("coaching_migration_jobs")
        .select("*")
        .eq("id", job_id)
        .eq("coach_id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not jobs:
        raise LookupError("migration_not_found")
    job = jobs[0]
    rows = (
        supa.table("coaching_migration_rows")
        .select(
            "id, row_number, raw, normalized, validation_status, issues, "
            "duplicate_client_id, client_id, invite_code, invited_at"
        )
        .eq("job_id", job_id)
        .order("row_number")
        .limit(MAX_ROWS)
        .execute()
        .data
        or []
    )
    job["rows"] = rows
    return job


def list_migration_jobs(coach_id: str, *, limit: int = 10) -> List[Dict[str, Any]]:
    return (
        get_coaching_supabase()
        .table("coaching_migration_jobs")
        .select(
            "id, status, source_type, original_filename, sheet_name, total_rows, "
            "ready_rows, warning_rows, error_rows, duplicate_rows, imported_rows, "
            "invited_rows, created_at"
        )
        .eq("coach_id", coach_id)
        .order("created_at", desc=True)
        .limit(max(1, min(limit, 50)))
        .execute()
        .data
        or []
    )


def save_mappings_and_validate(
    coach_id: str, job_id: str, mappings: Dict[str, str]
) -> Dict[str, Any]:
    job = get_migration_job(coach_id, job_id)
    if job.get("status") in ("importing",):
        raise MigrationError("Import is already running.")

    headers = set(job.get("headers") or [])
    clean_mappings: Dict[str, str] = {}
    used_fields: set[str] = set()
    for source_column, field in (mappings or {}).items():
        if source_column not in headers:
            continue
        if field != SKIP_FIELD and field in FIELD_DEFS and field not in used_fields:
            clean_mappings[source_column] = field
            used_fields.add(field)

    updates = validate_rows(job["rows"], clean_mappings, coach_id=coach_id)
    supa = get_coaching_supabase()
    for update in updates:
        payload = {k: v for k, v in update.items() if k != "id"}
        supa.table("coaching_migration_rows").update(payload).eq("id", update["id"]).execute()

    counts = _counts(updates)
    supa.table("coaching_migration_jobs").update(
        {
            "mappings": clean_mappings,
            "status": "ready_to_import",
            "updated_at": "now()",
            **counts,
        }
    ).eq("id", job_id).execute()

    return get_migration_job(coach_id, job_id)


# ── Commit (idempotent import) ──────────────────────────────────────────


def commit_migration(coach_id: str, job_id: str) -> Dict[str, Any]:
    job = get_migration_job(coach_id, job_id)
    if job.get("status") not in ("ready_to_import", "completed", "failed"):
        raise MigrationError("Confirm the column mapping before importing.")

    supa = get_coaching_supabase()
    supa.table("coaching_migration_jobs").update(
        {"status": "importing", "updated_at": "now()"}
    ).eq("id", job_id).execute()

    imported = 0
    failed = 0
    for row in job["rows"]:
        if row.get("client_id") or row.get("validation_status") not in ("ready", "warning"):
            continue
        normalized = row.get("normalized") or {}
        try:
            client_id = _import_client_row(coach_id, normalized)
            supa.table("coaching_migration_rows").update(
                {"client_id": client_id, "validation_status": "imported"}
            ).eq("id", row["id"]).execute()
            imported += 1
        except Exception as exc:  # noqa: BLE001 - isolate per-row failures
            _LOG.exception("migration row import failed (job=%s row=%s)", job_id, row.get("id"))
            failed += 1
            issues = list(row.get("issues") or [])
            issues.append({"level": "error", "message": f"Import failed: {exc}"})
            supa.table("coaching_migration_rows").update(
                {"validation_status": "error", "issues": issues}
            ).eq("id", row["id"]).execute()

    refreshed = get_migration_job(coach_id, job_id)
    counts = _counts(refreshed["rows"])
    # Partial failures stay visible on individual rows; the job still completes.
    supa.table("coaching_migration_jobs").update(
        {"status": "completed", "updated_at": "now()", **counts}
    ).eq("id", job_id).execute()

    result = get_migration_job(coach_id, job_id)
    result["just_imported"] = imported
    result["just_failed"] = failed
    return result


def _import_client_row(coach_id: str, normalized: Dict[str, Any]) -> str:
    """Create one unclaimed roster row. Re-checks the roster for idempotency."""
    from app.services.coaching_client import get_client_by_coach_email

    email = str(normalized.get("email") or "").strip().lower()
    if email:
        existing = get_client_by_coach_email(coach_id, email)
        if existing:
            return str(existing["id"])
    else:
        # coaching_clients.email is NOT NULL — stable placeholder for phone-only rows.
        seed = str(normalized.get("phone") or normalized.get("name") or secrets.token_hex(4))
        digest = hashlib.sha256(f"{coach_id}:{seed}".encode()).hexdigest()[:12]
        email = f"import+{digest}@import.fitfo"

    baseline: Dict[str, Any] = {}
    for key in ("experience_level", "injuries", "weight_lbs", "height_in", "age", "coach_notes"):
        if normalized.get(key) is not None:
            baseline[key] = normalized[key]

    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "email": email,
        "name": str(normalized.get("name") or "").strip() or email.split("@")[0],
        "status": "active",
        "source": "spreadsheet_import",
    }
    if normalized.get("phone"):
        payload["phone"] = normalized["phone"]
    if normalized.get("goal"):
        payload["goal_statement"] = str(normalized["goal"])[:2000]
    if normalized.get("timezone"):
        payload["timezone"] = str(normalized["timezone"])[:64]
    if normalized.get("instagram_handle"):
        payload["instagram_handle"] = str(normalized["instagram_handle"]).lstrip("@")[:80]
    if baseline:
        payload["baseline"] = baseline

    created = (
        get_coaching_supabase().table("coaching_clients").insert(payload).execute().data or []
    )
    if not created:
        raise MigrationError("Roster insert returned no row.")
    return str(created[0]["id"])


# ── Invitations (claim codes + email) ───────────────────────────────────


def _generate_claim_code(length: int = 8) -> str:
    return "".join(secrets.choice(_CLAIM_ALPHABET) for _ in range(length))


def _unique_claim_code() -> str:
    supa = get_coaching_supabase()
    for _ in range(8):
        code = _generate_claim_code()
        hit = (
            supa.table("coaching_entitlements")
            .select("id")
            .eq("claim_code", code)
            .limit(1)
            .execute()
            .data
        )
        if not hit:
            return code
    return _generate_claim_code(10)


def invite_client_by_email(
    coach_id: str, *, email: str, name: Optional[str] = None
) -> Dict[str, Any]:
    """Add one client by email: create a ghost roster row (if new), mint a
    claim code, and email the invite. Idempotent — re-inviting the same email
    reuses the ghost row and its existing claim code."""
    from app.services import coaching_emails
    from app.services.coaching_client import get_client_by_coach_email

    clean_email = str(email or "").strip().lower()
    if not _EMAIL_RE.match(clean_email):
        raise MigrationError("Enter a valid email address.")
    clean_name = str(name or "").strip()[:200]

    supa = get_coaching_supabase()
    client = get_client_by_coach_email(coach_id, clean_email)
    if client and client.get("profile_id"):
        raise MigrationError("This person is already on your roster with a FitFo account.")

    if not client:
        payload: Dict[str, Any] = {
            "coach_id": coach_id,
            "email": clean_email,
            "name": clean_name or clean_email.split("@")[0],
            "status": "active",
            "source": "coach_invite",
        }
        created = supa.table("coaching_clients").insert(payload).execute().data or []
        if not created:
            raise MigrationError("Could not create the client. Try again.")
        client = created[0]
    elif clean_name and not str(client.get("name") or "").strip():
        supa.table("coaching_clients").update({"name": clean_name}).eq(
            "id", client["id"]
        ).execute()

    # Reuse an existing unclaimed code for this client, else mint one.
    existing = (
        supa.table("coaching_entitlements")
        .select("id, claim_code, claimed_at")
        .eq("coach_id", coach_id)
        .eq("client_id", client["id"])
        .not_.is_("claim_code", "null")
        .is_("claimed_at", "null")
        .limit(1)
        .execute()
        .data
        or []
    )
    if existing:
        code = existing[0]["claim_code"]
    else:
        code = _unique_claim_code()
        supa.table("coaching_entitlements").insert(
            {
                "coach_id": coach_id,
                "client_id": client["id"],
                "email": clean_email,
                "access_active": True,
                "status": "active",
                "claim_code": code,
                "granted_at": "now()",
            }
        ).execute()

    sent = coaching_emails.send_migration_invite_email(
        to_email=clean_email,
        client_name=clean_name or str(client.get("name") or ""),
        coach_name=_coach_display(coach_id),
        access_code=code,
    )
    return {
        "client_id": str(client["id"]),
        "email": clean_email,
        "claim_code": code,
        "email_sent": bool(sent),
    }


def send_invitations(
    coach_id: str, job_id: str, *, row_ids: Optional[List[str]] = None
) -> Dict[str, Any]:
    """Mint claim codes + email invites for imported rows with an email address.

    Resending regenerates nothing: rows that already have an invite_code reuse
    it (the entitlement already exists) and just get another email.
    """
    from app.services import coaching_emails

    job = get_migration_job(coach_id, job_id)
    coach = _coach_display(coach_id)
    supa = get_coaching_supabase()

    wanted = set(row_ids or [])
    sent = 0
    skipped = 0
    for row in job["rows"]:
        if wanted and str(row["id"]) not in wanted:
            continue
        if row.get("validation_status") != "imported" or not row.get("client_id"):
            skipped += 1
            continue
        normalized = row.get("normalized") or {}
        email = str(normalized.get("email") or "").strip().lower()
        if not email or "@import.fitfo" in email:
            skipped += 1
            continue

        code = row.get("invite_code")
        if not code:
            code = _unique_claim_code()
            supa.table("coaching_entitlements").insert(
                {
                    "coach_id": coach_id,
                    "client_id": row["client_id"],
                    "email": email,
                    "access_active": True,
                    "status": "active",
                    "claim_code": code,
                    "granted_at": "now()",
                }
            ).execute()

        ok = coaching_emails.send_migration_invite_email(
            to_email=email,
            client_name=str(normalized.get("name") or ""),
            coach_name=coach,
            access_code=code,
        )
        supa.table("coaching_migration_rows").update(
            {"invite_code": code, **({"invited_at": "now()"} if ok else {})}
        ).eq("id", row["id"]).execute()
        if ok:
            sent += 1

    invited_total = sum(
        1 for r in get_migration_job(coach_id, job_id)["rows"] if r.get("invited_at")
    )
    supa.table("coaching_migration_jobs").update(
        {"invited_rows": invited_total, "updated_at": "now()"}
    ).eq("id", job_id).execute()

    return {"sent": sent, "skipped": skipped, "invited_rows": invited_total}


def _coach_display(coach_id: str) -> str:
    rows = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("name, brand_name")
        .eq("id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if rows:
        return str(rows[0].get("brand_name") or rows[0].get("name") or "Your coach")
    return "Your coach"
