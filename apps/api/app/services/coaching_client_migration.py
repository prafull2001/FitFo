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
    "sex": ("Sex", ["sex", "gender", "biologicalsex"]),
    "calories": (
        "Daily calories",
        ["calories", "cals", "kcal", "calorie", "calorietarget", "dailycalories"],
    ),
    "protein_g": ("Protein (g)", ["protein", "proteing", "protein_g", "pro"]),
    "carbs_g": ("Carbs (g)", ["carbs", "carbohydrates", "carbsg", "cho", "carb"]),
    "fat_g": ("Fat (g)", ["fat", "fatg", "fats"]),
    "water_oz": ("Water (oz)", ["water", "wateroz", "waterintake", "hydration"]),
    "steps": ("Daily steps", ["steps", "dailysteps", "steptarget", "stepgoal"]),
    "goal_target_date": (
        "Goal date",
        ["goaldate", "targetdate", "goaltargetdate", "deadline"],
    ),
    "check_in_day": ("Check-in day", ["checkin", "checkinday", "checkindayofweek"]),
    "supplements": ("Supplements", ["supplements", "supplement", "stack"]),
    "motivation": ("Motivation / why", ["motivation", "why", "yourwhy", "reason"]),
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

The PDF is usually a coaching workbook (Apex / Oreki-style Week 1–12 templates): page 1 has CLIENT INFORMATION + NUTRITIONAL TARGETS + goals; later pages are check-in trackers, photo grids, meal planners, and vitamin reference tables.

Return JSON: {"clients": [{...}]} — one object per distinct client. Allowed keys (omit unknowns):
- name: full name
- email, phone
- sex: "female" / "male" / "other" when stated (e.g. GENDER Female)
- age: years (number). DOB lines often look like "9 Apr 98 28 yrs" — use the stated age.
- height_in: height in inches (number). Convert feet/inches: 5'6 → 66. Ignore a wrong "(cm)" label if the value is clearly imperial.
- weight_lbs: CURRENT body weight in pounds (prefer CURRENT WEIGHT over START WEIGHT)
- goal: short + long term goals + goal date summary in their words
- goal_target_date: ISO date YYYY-MM-DD if a GOAL DATE is stated
- motivation: "YOUR WHY" / reasons for coaching
- injuries: injuries or limitations
- experience_level: beginner / intermediate / advanced if stated
- calories: daily calorie TARGET as a single integer (if a range like 1600–1650, use the midpoint rounded)
- protein_g, carbs_g, fat_g: daily macro targets in grams (integers; midpoint if ranged)
- water_oz: daily water target in US fluid ounces (4L → 135, 1 gallon → 128)
- steps: daily step target (if a range like 7000–10000, use the upper or midpoint as an integer)
- check_in_day: weekday name if stated (e.g. Monday)
- supplements: listed supplements / habit stack for vitamins if client-specific
- timezone, instagram_handle
- coach_notes: remaining useful coach context (phase, start date, cardio minutes, habit targets, training frequency). Under 1500 chars. Do NOT dump vitamin reference tables.

Critical — Apex nutritional targets are often concatenated after labels like DAY / CALS / PRO / CHO / FAT / WATER, e.g.:
"1600–1650 115–120 169 g 50–55 4L" or "1600ɮ1650115ɮ120169 g50ɮ554L"
Parse that as calories≈1625, protein_g≈118, carbs_g=169, fat_g≈53, water≈4L.

Rules:
- Only extract what the document states. Never invent emails/phones.
- Ignore template filler (vitamin tables, empty meal planners with 0 kcal, photo comparison grids, copyright footers).
- Merge the same client across pages into ONE object.
- Prefer CURRENT WEIGHT and the NUTRITIONAL TARGETS block on the client info page over zeros on meal-plan pages.
- If no client can be identified, return {"clients": []}.
"""


def _midpoint_int(lo: float, hi: float) -> int:
    return int(round((lo + hi) / 2.0))


def _liters_to_oz(liters: float) -> int:
    return int(round(liters * 33.814))


def _height_to_inches(raw: str) -> Optional[float]:
    text = (raw or "").strip()
    if not text:
        return None
    feet = re.search(r"(\d+)\s*['′]\s*(\d+)\s*(?:\"|″)?", text)
    if feet:
        return float(int(feet.group(1)) * 12 + int(feet.group(2)))
    feet_words = re.search(r"(\d+)\s*ft\.?\s*(\d+)\s*(?:in\.?)?", text, re.I)
    if feet_words:
        return float(int(feet_words.group(1)) * 12 + int(feet_words.group(2)))
    cm = re.search(r"(\d+(?:\.\d+)?)\s*cm", text, re.I)
    if cm:
        return round(float(cm.group(1)) / 2.54, 1)
    inches = re.search(r"(\d+(?:\.\d+)?)\s*(?:in|inches)\b", text, re.I)
    if inches:
        return float(inches.group(1))
    return None


def _parse_apex_nutrition_blob(blob: str) -> Dict[str, Any]:
    """Parse concatenated Apex NUTRITIONAL TARGETS text into structured macros.

    Real extractions look like:
      ``1600–1650115–120169 g50–554L``
      ``1600-1650 115-120 169g 50-55 4L``
    Order is always CALS → PRO → CHO → FAT → WATER.
    """
    if not blob:
        return {}
    cleaned = (
        blob.replace("ɮ", "-")
        .replace("–", "-")
        .replace("—", "-")
        .replace("\u00a0", " ")
    )
    cleaned = re.sub(r"\s+", " ", cleaned).strip()

    # Prefer spaced form first.
    spaced = re.search(
        r"(?P<cals>\d{3,4})\s*-\s*(?P<cals_hi>\d{3,4})\s+"
        r"(?P<pro>\d{2,3})\s*-\s*(?P<pro_hi>\d{2,3})\s+"
        r"(?P<cho>\d{2,3})\s*g?\s+"
        r"(?P<fat>\d{2,3})\s*-\s*(?P<fat_hi>\d{2,3})\s*"
        r"(?P<water>\d+(?:\.\d+)?)\s*L",
        cleaned,
        re.I,
    )
    if not spaced:
        spaced = re.search(
            r"(?P<cals>\d{3,4})\s*-\s*(?P<cals_hi>\d{3,4})"
            r"(?P<pro>\d{2,3})\s*-\s*(?P<pro_hi>\d{2,3})"
            r"(?P<cho>\d{2,3})\s*g"
            r"(?P<fat>\d{2,3})\s*-\s*(?P<fat_hi>\d{2,3})"
            r"(?P<water>\d+(?:\.\d+)?)L",
            cleaned.replace(" ", ""),
            re.I,
        )
    if not spaced:
        return {}

    out: Dict[str, Any] = {
        "calories": _midpoint_int(float(spaced.group("cals")), float(spaced.group("cals_hi"))),
        "protein_g": _midpoint_int(float(spaced.group("pro")), float(spaced.group("pro_hi"))),
        "carbs_g": int(round(float(spaced.group("cho")))),
        "fat_g": _midpoint_int(float(spaced.group("fat")), float(spaced.group("fat_hi"))),
        "water_oz": _liters_to_oz(float(spaced.group("water"))),
    }
    return out


def _enrich_client_from_workbook_text(
    client: Dict[str, Any], text: str
) -> Dict[str, Any]:
    """Deterministic fill-ins for Apex/Oreki workbook layouts the LLM often misses."""
    out = dict(client)
    # Page 1 holds the client info / targets; later pages are trackers & filler.
    head = text[:2500]
    compact = re.sub(r"[ \t]+", " ", head)
    compact = compact.replace("ɮ", "-").replace("–", "-").replace("—", "-")
    full = re.sub(r"[ \t]+", " ", text).replace("ɮ", "-").replace("–", "-").replace("—", "-")

    if not out.get("name"):
        name_m = re.search(
            r"\bNAME[ \t]+([A-Z][A-Za-z'’\-]+(?:[ \t]+[A-Z][A-Za-z'’\-]+)+)",
            head,
        )
        if name_m:
            out["name"] = re.sub(r"\s+", " ", name_m.group(1)).strip()

    if not out.get("sex"):
        # Apex often jams labels: "GENDERFemaleUSDA…" — no trailing word break.
        sex_m = re.search(r"\bGENDER\s*(Female|Male|Other)", full, re.I)
        if sex_m:
            out["sex"] = sex_m.group(1).strip().lower()

    if out.get("age") is None:
        # Prefer "28 yrs" on the DOB line; avoid matching week numbers later.
        age_m = re.search(r"DOB[^\n]{0,60}?(\d{1,2})\s*yrs?\b", compact, re.I) or re.search(
            r"(\d{1,2})\s*yrs?\b", compact, re.I
        )
        if age_m:
            age = int(age_m.group(1))
            if 10 <= age <= 90:
                out["age"] = age

    if out.get("height_in") is None:
        height_m = re.search(
            r"HEIGHT[^\n]{0,40}?(\d+\s*['′]\s*\d+(?:\s*(?:\"|″))?|\d+\s*ft\.?\s*\d+|\d+(?:\.\d+)?\s*cm)",
            compact,
            re.I,
        )
        inches = _height_to_inches(height_m.group(1)) if height_m else None
        if inches:
            out["height_in"] = inches

    if out.get("weight_lbs") is None:
        weight_m = re.search(
            r"CURRENT\s*WEIGHT[^\d]{0,20}(\d+(?:\.\d+)?)",
            compact,
            re.I,
        ) or re.search(r"\bBW\s*\(lbs\)\s*(\d+(?:\.\d+)?)", full, re.I)
        if weight_m:
            out["weight_lbs"] = float(weight_m.group(1))

    if out.get("goal_target_date") is None:
        goal_m = re.search(
            r"GOAL\s*DATE\s*(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})",
            compact,
            re.I,
        )
        if goal_m:
            out["goal_target_date"] = goal_m.group(1).strip()

    if not out.get("check_in_day"):
        check_m = re.search(
            r"CHECK[- ]?IN\s*DAY\s*(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)",
            compact,
            re.I,
        )
        if check_m:
            out["check_in_day"] = check_m.group(1).capitalize()

    if out.get("steps") is None:
        # Habit line "10,000 steps per day" is cleaner than jammed ACTIVITY TARGETS.
        habit_steps = re.search(
            r"(\d{1,2}(?:,\d{3})+|\d{4,5})\s*steps\s*per\s*day",
            compact,
            re.I,
        )
        if habit_steps:
            out["steps"] = int(habit_steps.group(1).replace(",", ""))
        else:
            steps_m = re.search(
                r"(?:^|\s)(\d{4,5})\s*-\s*(\d{4,5})(?=\d{2,3}\s*min|\s)",
                compact,
                re.I,
            )
            if steps_m:
                out["steps"] = _midpoint_int(
                    float(steps_m.group(1)), float(steps_m.group(2))
                )

    # Nutritional targets blob — fill any missing macro fields.
    if any(out.get(k) is None for k in ("calories", "protein_g", "carbs_g", "fat_g", "water_oz")):
        window_m = re.search(
            r"NUTRITIONAL\s*TARGETS(.{0,260})",
            compact,
            re.I | re.S,
        )
        blob = window_m.group(1) if window_m else compact
        # Also try the START WEIGHT line which often holds the jammed macros.
        start_line = re.search(r"START\s*WEIGHT[^\n]+", compact, re.I)
        if start_line:
            blob = f"{blob} {start_line.group(0)}"
        macros = _parse_apex_nutrition_blob(blob)
        if not macros:
            macros = _parse_apex_nutrition_blob(compact)
        for key, value in macros.items():
            if out.get(key) is None:
                out[key] = value

    if not out.get("goal"):
        shorts = re.findall(
            r"SHORT\s*TERM\s*GOALS.*?((?:\n\s*\d+\s+[^\n]+){1,3})",
            compact,
            re.I | re.S,
        )
        longs = re.findall(
            r"LONG\s*TERM\s*GOALS.*?((?:\n\s*\d+\s+[^\n]+){1,3})",
            compact,
            re.I | re.S,
        )
        parts: List[str] = []
        if shorts:
            parts.append("Short term: " + " · ".join(re.findall(r"\d+\s+([^\n]+)", shorts[0])))
        if longs:
            parts.append("Long term: " + " · ".join(re.findall(r"\d+\s+([^\n]+)", longs[0])))
        if parts:
            out["goal"] = " | ".join(parts)[:2000]

    if not out.get("motivation"):
        why = re.search(
            r"YOUR\s*WHY.*?((?:\n\s*\d+\s+[^\n]+){1,3})",
            compact,
            re.I | re.S,
        )
        if why:
            reasons = re.findall(r"\d+\s+([^\n]+)", why.group(1))
            if reasons:
                out["motivation"] = " · ".join(r.strip() for r in reasons)[:2000]

    if not out.get("coach_notes"):
        note_bits: List[str] = []
        # Jammed layout: "7000-10000150 min of zone 2 a weekFB 3X"
        cardio = re.search(
            r"(?:\d{4,5}\s*-\s*\d{4,5})?(\d{2,3})\s*min of zone\s*2",
            compact,
            re.I,
        )
        if cardio:
            note_bits.append(f"Cardio: {cardio.group(1)} min zone 2 / week")
        training = re.search(r"FB\s*(\d+)\s*X\b", compact, re.I)
        if training:
            note_bits.append(f"Training: FB {training.group(1)}x / week")
        if out.get("check_in_day"):
            note_bits.append(f"Check-in: {out['check_in_day']}")
        if out.get("steps") is not None:
            note_bits.append(f"Steps: {out['steps']}/day")
        if note_bits:
            out["coach_notes"] = " · ".join(note_bits)

    return out


# Workbook layout fields the deterministic Apex parser is more reliable at
# than the LLM (jammed PDF text often confuses the model).
_WORKBOOK_TRUSTED_FIELDS = frozenset(
    {
        "name",
        "sex",
        "age",
        "height_in",
        "weight_lbs",
        "calories",
        "protein_g",
        "carbs_g",
        "fat_g",
        "water_oz",
        "steps",
        "goal",
        "goal_target_date",
        "motivation",
        "check_in_day",
        "coach_notes",
    }
)


def _merge_workbook_and_ai(
    seed: Dict[str, Any], ai: Dict[str, Any]
) -> Dict[str, Any]:
    """Prefer deterministic workbook values for macros/stats; keep AI for contact."""
    merged = dict(ai)
    for key, value in seed.items():
        if value is None or value == "":
            continue
        if key in _WORKBOOK_TRUSTED_FIELDS or not merged.get(key):
            merged[key] = value
    return merged


def _ai_extract_clients_from_pdf_text(text: str) -> List[Dict[str, Any]]:
    """LLM extraction merged with deterministic Apex workbook parsing.

    Workbook PDFs jam calories/macros into unreadable blobs — the regex
    enricher usually recovers more than the model. We always run enrich first,
    then let the LLM fill contact fields the template rarely has.
    """
    import asyncio

    from app.services import llm_json

    seed = _enrich_client_from_workbook_text({}, text)

    async def _run() -> Dict[str, Any]:
        return await llm_json.chat_json(
            _PDF_EXTRACT_PROMPT,
            {"document_text": text},
            label="client_migration_pdf",
            temperature=0.1,
            max_tokens=5000,
        )

    ai_clients: List[Dict[str, Any]] = []
    try:
        result = asyncio.run(_run())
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
                ai_clients.append(clean)
    except RuntimeError as exc:
        raise MigrationError("PDF import could not run right now. Try again.") from exc
    except Exception:  # noqa: BLE001
        _LOG.exception("client migration PDF AI extraction failed; using workbook parse")

    clients: List[Dict[str, Any]] = []
    if ai_clients:
        for ai in ai_clients:
            # Single-client workbooks: always overlay the page-1 seed.
            base = seed if (seed.get("name") or seed.get("calories")) else {}
            merged = _merge_workbook_and_ai(base, ai)
            clients.append(_enrich_client_from_workbook_text(merged, text))
    elif seed.get("name") or seed.get("calories"):
        clients.append(seed)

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


def _to_int(value: str) -> Optional[int]:
    number = _to_float(value)
    if number is None:
        return None
    return int(round(number))


def _parse_goal_date(value: str) -> Optional[str]:
    """Best-effort → YYYY-MM-DD for coaching_clients.goal_target_date."""
    text = (value or "").strip()
    if not text:
        return None
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return text
    from datetime import datetime

    for fmt in ("%d %B %Y", "%d %b %Y", "%B %d %Y", "%b %d %Y", "%m/%d/%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(text, fmt).date().isoformat()
        except ValueError:
            continue
    return None


def _normalize_water_oz(value: str) -> Optional[int]:
    text = (value or "").strip().lower()
    if not text:
        return None
    liters = re.search(r"(\d+(?:\.\d+)?)\s*l\b", text)
    if liters:
        return _liters_to_oz(float(liters.group(1)))
    gallons = re.search(r"(\d+(?:\.\d+)?)\s*gal", text)
    if gallons:
        return int(round(float(gallons.group(1)) * 128))
    return _to_int(text)


def normalize_row(
    raw: Dict[str, str], mappings: Dict[str, str]
) -> Tuple[Dict[str, Any], List[Dict[str, str]]]:
    """Apply confirmed mappings to one raw row → canonical client dict + issues."""
    data: Dict[str, Any] = {}
    issues: List[Dict[str, str]] = []
    int_fields = ("calories", "protein_g", "carbs_g", "fat_g", "steps", "age")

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
        elif field == "height_in":
            inches = _height_to_inches(value)
            if inches is None:
                inches = _to_float(value)
            if inches is not None:
                data["height_in"] = inches
        elif field == "weight_lbs":
            number = _to_float(value)
            if number is not None:
                data["weight_lbs"] = number
        elif field == "water_oz":
            oz = _normalize_water_oz(value)
            if oz is not None:
                data["water_oz"] = oz
        elif field in int_fields:
            number = _to_int(value)
            if number is not None:
                data[field] = number
        elif field == "sex":
            sex = value.strip().lower()
            if sex in ("f", "female", "woman", "w"):
                data["sex"] = "female"
            elif sex in ("m", "male", "man"):
                data["sex"] = "male"
            elif sex:
                data["sex"] = sex[:32]
        elif field == "goal_target_date":
            parsed = _parse_goal_date(value)
            if parsed:
                data["goal_target_date"] = parsed
            else:
                # Keep raw text in notes path via coach_notes later if needed.
                data["goal_target_date"] = value[:64]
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

    # Surface everything we'll write so the review UI isn't just macros.
    if any(data.get(k) is not None for k in ("calories", "protein_g", "carbs_g", "fat_g")):
        bits = []
        if data.get("calories") is not None:
            bits.append(f"{data['calories']} kcal")
        macros = "".join(
            f"{label}{data[key]}"
            for label, key in (("P", "protein_g"), ("/C", "carbs_g"), ("/F", "fat_g"))
            if data.get(key) is not None
        )
        if macros:
            bits.append(macros)
        extras = []
        if data.get("water_oz") is not None:
            extras.append(f"{data['water_oz']} oz water")
        if data.get("steps") is not None:
            extras.append(f"{data['steps']} steps")
        detail = ", ".join(bits + extras)
        issues.append(
            {
                "level": "warning",
                "message": (
                    f"Diet targets found{f': {detail}' if detail else ''}"
                    " — will save to their Diet tab."
                ),
            }
        )

    profile_bits: List[str] = []
    if data.get("weight_lbs") is not None:
        profile_bits.append(f"{data['weight_lbs']} lb")
    if data.get("height_in") is not None:
        try:
            inches = float(data["height_in"])
            profile_bits.append(f"{int(inches // 12)}'{int(inches % 12)}\"")
        except (TypeError, ValueError):
            profile_bits.append(f"{data['height_in']} in")
    if data.get("age") is not None:
        profile_bits.append(f"age {data['age']}")
    if data.get("sex"):
        profile_bits.append(str(data["sex"]))
    if data.get("check_in_day"):
        profile_bits.append(f"check-in {data['check_in_day']}")
    if data.get("goal"):
        profile_bits.append("goals")
    if data.get("motivation"):
        profile_bits.append("motivation")
    if profile_bits:
        issues.append(
            {
                "level": "warning",
                "message": (
                    "Profile found: "
                    + ", ".join(profile_bits)
                    + " — will save to intake & client profile."
                ),
            }
        )
    return data, issues


def _existing_roster(coach_id: str) -> List[Dict[str, Any]]:
    return (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, email, name, profile_id, status")
        .eq("coach_id", coach_id)
        .limit(5000)
        .execute()
        .data
        or []
    )


def _existing_roster_by_email(coach_id: str) -> Dict[str, Dict[str, Any]]:
    return {
        str(r.get("email") or "").strip().lower(): r
        for r in _existing_roster(coach_id)
        if r.get("email") and "@import.fitfo" not in str(r.get("email") or "").lower()
    }


def _find_roster_match(
    roster: List[Dict[str, Any]], normalized: Dict[str, Any]
) -> Optional[Dict[str, Any]]:
    """Match an existing client by real email, else by exact name (case-insensitive)."""
    email = str(normalized.get("email") or "").strip().lower()
    if email and "@import.fitfo" not in email:
        for row in roster:
            if str(row.get("email") or "").strip().lower() == email:
                return row
    name = str(normalized.get("name") or "").strip().lower()
    if name:
        for row in roster:
            if str(row.get("name") or "").strip().lower() == name:
                return row
    return None


def validate_rows(
    job_rows: List[Dict[str, Any]], mappings: Dict[str, str], *, coach_id: str
) -> List[Dict[str, Any]]:
    """Re-normalize + validate every row. Returns update payloads per row id."""
    roster = _existing_roster(coach_id)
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

        existing = _find_roster_match(roster, normalized)
        if existing:
            duplicate_client_id = str(existing.get("id"))
            # Workbook re-imports enrich the existing client (diet + profile)
            # instead of skipping — coaches re-upload Apex PDFs to fill Diet.
            issues.append(
                {
                    "level": "warning",
                    "message": (
                        f"Already on your roster as “{existing.get('name') or 'client'}”"
                        + (" (linked to app account)" if existing.get("profile_id") else "")
                        + " — will update diet & profile from this file."
                    ),
                }
            )
            normalized["_existing_client_id"] = duplicate_client_id

        levels = {issue["level"] for issue in issues}
        if "error" in levels:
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


def _baseline_from_normalized(normalized: Dict[str, Any]) -> Dict[str, Any]:
    baseline: Dict[str, Any] = {}
    for key in (
        "experience_level",
        "injuries",
        "weight_lbs",
        "height_in",
        "age",
        "sex",
        "coach_notes",
        "check_in_day",
        "supplements",
        "motivation",
    ):
        if normalized.get(key) is not None and normalized.get(key) != "":
            baseline[key] = normalized[key]
    return baseline


def _client_payload_from_normalized(
    coach_id: str, normalized: Dict[str, Any], *, email: str
) -> Dict[str, Any]:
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
    goal_date = normalized.get("goal_target_date")
    if goal_date:
        parsed = _parse_goal_date(str(goal_date)) or (
            str(goal_date) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(goal_date)) else None
        )
        if parsed:
            payload["goal_target_date"] = parsed
    if normalized.get("timezone"):
        payload["timezone"] = str(normalized["timezone"])[:64]
    if normalized.get("instagram_handle"):
        payload["instagram_handle"] = str(normalized["instagram_handle"]).lstrip("@")[:80]
    baseline = _baseline_from_normalized(normalized)
    if baseline:
        payload["baseline"] = baseline
    return payload


def _apply_nutrition_from_normalized(client_id: str, normalized: Dict[str, Any]) -> None:
    patch: Dict[str, Any] = {}
    for key in ("calories", "protein_g", "carbs_g", "fat_g", "water_oz", "steps"):
        if normalized.get(key) is not None:
            try:
                patch[key] = int(round(float(normalized[key])))
            except (TypeError, ValueError):
                continue
    if not patch:
        return
    # Infer cut/maintain/bulk only when we have calories but no maintenance.
    if patch.get("calories") and "goal_tier" not in patch:
        # Workbook targets without maintenance → leave tier unset; coach can pick.
        pass
    from app.services import coaching_nutrition_service

    coaching_nutrition_service.update_targets(client_id, patch, source="coach")


def _apply_intake_from_normalized(client_id: str, normalized: Dict[str, Any]) -> None:
    """Seed a lightweight intake row so Diet/About panels show body stats + goals."""
    response: Dict[str, Any] = {"client_id": client_id}
    if normalized.get("age") is not None:
        try:
            response["age"] = int(normalized["age"])
        except (TypeError, ValueError):
            pass
    if normalized.get("sex"):
        response["sex"] = str(normalized["sex"])[:32]
    if normalized.get("height_in") is not None:
        try:
            response["height_in"] = float(normalized["height_in"])
        except (TypeError, ValueError):
            pass
    if normalized.get("weight_lbs") is not None:
        try:
            response["weight_lbs"] = float(normalized["weight_lbs"])
        except (TypeError, ValueError):
            pass
    if normalized.get("experience_level"):
        response["experience_level"] = str(normalized["experience_level"])[:64]
    if normalized.get("injuries"):
        response["injuries"] = str(normalized["injuries"])[:2000]
    if normalized.get("goal"):
        response["primary_goal"] = str(normalized["goal"])[:500]
        response["goals"] = [str(normalized["goal"])[:500]]
    if normalized.get("motivation"):
        response["motivation"] = str(normalized["motivation"])[:2000]
    if normalized.get("supplements"):
        # Column is jsonb — store as a simple list of strings.
        supp = str(normalized["supplements"]).strip()
        if supp:
            response["supplements"] = [s.strip() for s in re.split(r"[,;|/]+", supp) if s.strip()]
    if normalized.get("goal_target_date"):
        parsed = _parse_goal_date(str(normalized["goal_target_date"]))
        if parsed:
            response["goal_target_date"] = parsed

    # Only write if we have something useful beyond client_id.
    if len(response) <= 1:
        return

    from datetime import datetime, timezone

    response["completed_at"] = datetime.now(timezone.utc).isoformat()
    extra: Dict[str, Any] = {"source": "workbook_import"}
    if normalized.get("check_in_day"):
        extra["check_in_day"] = normalized["check_in_day"]
    if normalized.get("supplements") and "supplements" not in response:
        extra["supplements"] = str(normalized["supplements"])[:500]
    response["extra"] = extra

    supa = get_coaching_supabase()
    existing = (
        supa.table("coaching_intake_responses")
        .select("id")
        .eq("client_id", client_id)
        .order("created_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    if existing:
        # Merge onto the latest intake without wiping coach/client-entered fields
        # that aren't in this import.
        update = {k: v for k, v in response.items() if k != "client_id"}
        supa.table("coaching_intake_responses").update(update).eq(
            "id", existing[0]["id"]
        ).execute()
    else:
        supa.table("coaching_intake_responses").insert(response).execute()


def _import_client_row(coach_id: str, normalized: Dict[str, Any]) -> str:
    """Create or enrich one roster row, then write diet targets + intake."""
    from app.services.coaching_client import get_client_by_coach_email

    existing_id = str(normalized.get("_existing_client_id") or "").strip() or None
    email = str(normalized.get("email") or "").strip().lower()
    existing: Optional[Dict[str, Any]] = None

    if existing_id:
        hit = (
            get_coaching_supabase()
            .table("coaching_clients")
            .select("id, email, baseline, name")
            .eq("id", existing_id)
            .eq("coach_id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        existing = hit[0] if hit else None
    elif email and "@import.fitfo" not in email:
        existing = get_client_by_coach_email(coach_id, email)
    else:
        match = _find_roster_match(_existing_roster(coach_id), normalized)
        if match:
            existing = match

    if existing:
        client_id = str(existing["id"])
        # Keep a real email if the roster already has one; don't overwrite with
        # a placeholder when the workbook has no email.
        keep_email = str(existing.get("email") or "").strip().lower()
        if keep_email and "@import.fitfo" not in keep_email:
            email = keep_email
        elif not email or "@import.fitfo" in email:
            seed = str(normalized.get("phone") or normalized.get("name") or client_id)
            digest = hashlib.sha256(f"{coach_id}:{seed}".encode()).hexdigest()[:12]
            email = keep_email or f"import+{digest}@import.fitfo"

        payload = _client_payload_from_normalized(coach_id, normalized, email=email)
        # Merge baseline rather than wiping prior keys.
        prior_baseline = existing.get("baseline") if isinstance(existing.get("baseline"), dict) else {}
        if not isinstance(prior_baseline, dict):
            prior_baseline = {}
        new_baseline = payload.pop("baseline", None) or {}
        if prior_baseline or new_baseline:
            payload["baseline"] = {**prior_baseline, **new_baseline}
        # Never clobber coach_id / status on update.
        payload.pop("coach_id", None)
        payload.pop("status", None)
        get_coaching_supabase().table("coaching_clients").update(payload).eq(
            "id", client_id
        ).execute()
    else:
        if not email or "@import.fitfo" in email:
            # coaching_clients.email is NOT NULL — stable placeholder for phone-only rows.
            seed = str(normalized.get("phone") or normalized.get("name") or secrets.token_hex(4))
            digest = hashlib.sha256(f"{coach_id}:{seed}".encode()).hexdigest()[:12]
            email = f"import+{digest}@import.fitfo"
        payload = _client_payload_from_normalized(coach_id, normalized, email=email)
        created = (
            get_coaching_supabase().table("coaching_clients").insert(payload).execute().data or []
        )
        if not created:
            raise MigrationError("Roster insert returned no row.")
        client_id = str(created[0]["id"])

    try:
        _apply_nutrition_from_normalized(client_id, normalized)
    except Exception:  # noqa: BLE001 - don't fail the whole row if diet write hiccups
        _LOG.exception("migration nutrition write failed (client=%s)", client_id)

    try:
        _apply_intake_from_normalized(client_id, normalized)
    except Exception:  # noqa: BLE001
        _LOG.exception("migration intake write failed (client=%s)", client_id)

    return client_id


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


CLIENT_TYPE_ONE_ON_ONE = "one_on_one"
CLIENT_TYPE_COMMUNITY = "community"
CLIENT_TYPES = (CLIENT_TYPE_ONE_ON_ONE, CLIENT_TYPE_COMMUNITY)

# Entry points that imply a community membership rather than 1:1 coaching.
# Matched against the origin path/label the caller passes through (for example
# a signup that came from fitfo.app/community).
_COMMUNITY_ORIGIN_RE = re.compile(r"(^|[/._-])communit", re.IGNORECASE)


def resolve_client_type(
    client_type: Optional[str], *, origin: Optional[str] = None
) -> str:
    """
    Which product a new client belongs to.

    An explicit pick from the coach always wins. Otherwise we infer from where
    they came from — anyone arriving through a community entry point is a
    community member — and fall back to 1:1, which is the default product.
    """
    explicit = str(client_type or "").strip().lower()
    if explicit in CLIENT_TYPES:
        return explicit
    if explicit in ("1:1", "1on1", "one-on-one", "private", "coaching"):
        return CLIENT_TYPE_ONE_ON_ONE
    if explicit in ("community", "coaching_community", "coaching-community"):
        return CLIENT_TYPE_COMMUNITY

    if origin and _COMMUNITY_ORIGIN_RE.search(str(origin)):
        return CLIENT_TYPE_COMMUNITY
    return CLIENT_TYPE_ONE_ON_ONE


def invite_client_by_email(
    coach_id: str,
    *,
    email: str,
    name: Optional[str] = None,
    client_type: Optional[str] = None,
    origin: Optional[str] = None,
    tier: Optional[str] = None,
    offer_id: Optional[str] = None,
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
    resolved_type = resolve_client_type(client_type, origin=origin)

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
            "client_type": resolved_type,
        }
        created = supa.table("coaching_clients").insert(payload).execute().data or []
        if not created:
            raise MigrationError("Could not create the client. Try again.")
        client = created[0]
    else:
        patch: Dict[str, Any] = {}
        if clean_name and not str(client.get("name") or "").strip():
            patch["name"] = clean_name
        # An explicit pick on a re-invite corrects the existing row; a bare
        # re-invite (no pick, no community origin) leaves it alone.
        if (client_type or origin) and resolved_type != client.get("client_type"):
            patch["client_type"] = resolved_type
        if patch:
            supa.table("coaching_clients").update(patch).eq("id", client["id"]).execute()

    resolved_offer_id = _resolve_offer_id(coach_id, offer_id=offer_id, tier=tier)
    norm_tier = _normalize_tier(tier)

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
        # Re-inviting with a different tier/package retargets the unclaimed code.
        retarget: Dict[str, Any] = {}
        if resolved_offer_id:
            retarget["offer_id"] = resolved_offer_id
        if norm_tier:
            retarget["tier"] = norm_tier
        if retarget:
            _update_entitlement_with_tier_fallback(
                supa, existing[0]["id"], retarget
            )
    else:
        code = _unique_claim_code()
        insert_row: Dict[str, Any] = {
            "coach_id": coach_id,
            "client_id": client["id"],
            "email": clean_email,
            "access_active": True,
            "status": "active",
            "claim_code": code,
            "granted_at": "now()",
        }
        if resolved_offer_id:
            insert_row["offer_id"] = resolved_offer_id
        if norm_tier:
            insert_row["tier"] = norm_tier
        _insert_entitlement_with_tier_fallback(supa, insert_row)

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
        "claim_code_display": _format_claim_code_display(str(code)),
        "email_sent": bool(sent),
        "name": clean_name or str(client.get("name") or "") or None,
        "already_linked": False,
    }


def _normalize_tier(tier: Optional[str]) -> Optional[str]:
    raw = str(tier or "").strip().lower()
    if raw in ("low_tier", "low"):
        return "low_tier"
    if raw in ("high_tier", "high"):
        return "high_tier"
    return None


def _is_missing_tier_column(exc: BaseException) -> bool:
    text = str(exc).lower()
    return "tier" in text and (
        "column" in text or "schema cache" in text or "pgrst204" in text
    )


def _insert_entitlement_with_tier_fallback(supa, insert_row: Dict[str, Any]) -> None:
    """Insert an entitlement, retrying without ``tier`` when the column is not
    present yet (199_coaching_entitlement_tier.sql not applied). The offer-based
    tier path (197) still works, so minting never hard-fails on a stale schema.
    """
    try:
        supa.table("coaching_entitlements").insert(insert_row).execute()
    except Exception as exc:
        if "tier" in insert_row and _is_missing_tier_column(exc):
            fallback = {k: v for k, v in insert_row.items() if k != "tier"}
            supa.table("coaching_entitlements").insert(fallback).execute()
        else:
            raise


def _update_entitlement_with_tier_fallback(
    supa, entitlement_id: str, patch: Dict[str, Any]
) -> None:
    try:
        supa.table("coaching_entitlements").update(patch).eq(
            "id", entitlement_id
        ).execute()
    except Exception as exc:
        if "tier" in patch and _is_missing_tier_column(exc):
            fallback = {k: v for k, v in patch.items() if k != "tier"}
            if fallback:
                supa.table("coaching_entitlements").update(fallback).eq(
                    "id", entitlement_id
                ).execute()
        else:
            raise


def _resolve_offer_id(
    coach_id: str,
    *,
    offer_id: Optional[str] = None,
    tier: Optional[str] = None,
) -> Optional[str]:
    """Pick which coaching_offer a coach-minted access code maps to.

    An explicit ``offer_id`` wins. Otherwise, when a ``tier`` is chosen, resolve
    it to the coach's active published offer of that tier (lowest sort_order).
    The entitlement's ``offer_id`` is what the mobile hub reads to branch a
    client into the high_tier (1:1) vs low_tier (community) flow, so this is how
    a coach's "mark this package low/high tier" choice actually reaches the app.
    Returns ``None`` when there's nothing to attach (unchanged legacy behavior:
    a null offer_id defaults to the high_tier flow).
    """
    explicit = str(offer_id or "").strip()
    if explicit:
        return explicit
    norm = _normalize_tier(tier)
    if not norm:
        return None
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_offers")
            .select("id, sort_order")
            .eq("coach_id", coach_id)
            .eq("tier", norm)
            .eq("active", True)
            .order("sort_order")
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:  # pragma: no cover - resolution is best-effort
        _LOG.warning("offer tier resolution failed for coach %s", coach_id, exc_info=True)
        return None
    return str(rows[0]["id"]) if rows else None


def create_client_access_code(
    coach_id: str,
    *,
    name: Optional[str] = None,
    email: Optional[str] = None,
    client_type: Optional[str] = None,
    origin: Optional[str] = None,
    tier: Optional[str] = None,
    offer_id: Optional[str] = None,
) -> Dict[str, Any]:
    """One-shot access code for coaches to text/DM clients.

    Optional email → create/reuse that roster slot and email the code when
    possible. No email → new placeholder client + code ready to copy.

    `client_type` is the coach's pick in the modal; `origin` is where the
    person came from, which marks community entry points automatically.
    """
    clean_email = str(email or "").strip().lower()
    clean_name = str(name or "").strip()[:200]
    resolved_type = resolve_client_type(client_type, origin=origin)

    if clean_email:
        if _is_placeholder_import_email(clean_email):
            raise MigrationError("Enter a real email address.")
        return invite_client_by_email(
            coach_id,
            email=clean_email,
            name=clean_name or None,
            client_type=client_type,
            origin=origin,
            tier=tier,
            offer_id=offer_id,
        )

    digest = hashlib.sha256(
        f"{coach_id}:{clean_name}:{secrets.token_hex(8)}".encode()
    ).hexdigest()[:12]
    placeholder = f"import+{digest}@import.fitfo"
    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "email": placeholder,
        "name": clean_name or "New client",
        "status": "active",
        "source": "access_code",
        "client_type": resolved_type,
    }
    created = (
        get_coaching_supabase().table("coaching_clients").insert(payload).execute().data
        or []
    )
    if not created:
        raise MigrationError("Could not create the access code. Try again.")
    return issue_client_access_code(
        coach_id, str(created[0]["id"]), tier=tier, offer_id=offer_id
    )


def _is_placeholder_import_email(email: str) -> bool:
    return "@import.fitfo" in str(email or "").strip().lower()


def issue_client_access_code(
    coach_id: str,
    client_id: str,
    *,
    email: Optional[str] = None,
    tier: Optional[str] = None,
    offer_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Mint (or reuse) a claim code for an existing unlinked roster client.

    Coaches use this from the client profile when someone was imported or
    added without a FitFo account. Idempotent — returns the same unclaimed
    code on repeat. Emails when a real address is available (or provided).
    """
    from app.services import coaching_emails
    from app.services.coaching_client import get_client_by_id

    client = get_client_by_id(client_id)
    if not client or str(client.get("coach_id") or "") != str(coach_id):
        raise MigrationError("Client not found.")
    if client.get("profile_id"):
        raise MigrationError("This client already has a linked FitFo account.")

    override = str(email or "").strip().lower()
    if override and not _EMAIL_RE.match(override):
        raise MigrationError("Enter a valid email address.")
    if override and _is_placeholder_import_email(override):
        raise MigrationError("Enter a real email address.")

    roster_email = str(client.get("email") or "").strip().lower()
    send_to: Optional[str] = None
    if override:
        send_to = override
    elif roster_email and _EMAIL_RE.match(roster_email) and not _is_placeholder_import_email(
        roster_email
    ):
        send_to = roster_email

    entitlement_email = send_to or roster_email
    if not entitlement_email or not _EMAIL_RE.match(entitlement_email):
        seed = str(client.get("phone") or client.get("name") or client_id)
        digest = hashlib.sha256(f"{coach_id}:{seed}".encode()).hexdigest()[:12]
        entitlement_email = f"import+{digest}@import.fitfo"

    supa = get_coaching_supabase()
    if override and (not roster_email or _is_placeholder_import_email(roster_email)):
        supa.table("coaching_clients").update({"email": override}).eq(
            "id", client_id
        ).execute()
        roster_email = override

    resolved_offer_id = _resolve_offer_id(coach_id, offer_id=offer_id, tier=tier)
    norm_tier = _normalize_tier(tier)

    existing = (
        supa.table("coaching_entitlements")
        .select("id, claim_code, claimed_at")
        .eq("coach_id", coach_id)
        .eq("client_id", client_id)
        .not_.is_("claim_code", "null")
        .is_("claimed_at", "null")
        .limit(1)
        .execute()
        .data
        or []
    )
    if existing:
        code = str(existing[0]["claim_code"])
        # Re-issuing with a different tier/package should retarget the still
        # unclaimed code so the flow it opens matches the coach's latest pick.
        retarget: Dict[str, Any] = {}
        if resolved_offer_id:
            retarget["offer_id"] = resolved_offer_id
        if norm_tier:
            retarget["tier"] = norm_tier
        if retarget:
            _update_entitlement_with_tier_fallback(
                supa, existing[0]["id"], retarget
            )
    else:
        code = _unique_claim_code()
        insert_row: Dict[str, Any] = {
            "coach_id": coach_id,
            "client_id": client_id,
            "email": entitlement_email,
            "access_active": True,
            "status": "active",
            "claim_code": code,
            "granted_at": "now()",
        }
        if resolved_offer_id:
            insert_row["offer_id"] = resolved_offer_id
        if norm_tier:
            insert_row["tier"] = norm_tier
        _insert_entitlement_with_tier_fallback(supa, insert_row)

    sent = False
    if send_to:
        sent = bool(
            coaching_emails.send_migration_invite_email(
                to_email=send_to,
                client_name=str(client.get("name") or client.get("preferred_name") or ""),
                coach_name=_coach_display(coach_id),
                access_code=code,
            )
        )

    return {
        "client_id": str(client_id),
        "email": send_to,
        "claim_code": code,
        "claim_code_display": _format_claim_code_display(code),
        "email_sent": sent,
        "already_linked": False,
    }


def _format_claim_code_display(code: str) -> str:
    raw = (code or "").strip().upper().replace("-", "").replace(" ", "")
    if len(raw) == 8:
        return f"{raw[:4]}-{raw[4:]}"
    return raw


def _entitlement_email_for_row(
    coach_id: str, row: Dict[str, Any], normalized: Dict[str, Any]
) -> str:
    """Real email when present; otherwise a stable placeholder for claim-code minting."""
    email = str(normalized.get("email") or "").strip().lower()
    if email and "@import.fitfo" not in email and _EMAIL_RE.match(email):
        return email
    client_id = str(row.get("client_id") or "")
    seed = str(normalized.get("phone") or normalized.get("name") or client_id or row.get("id"))
    digest = hashlib.sha256(f"{coach_id}:{seed}".encode()).hexdigest()[:12]
    return f"import+{digest}@import.fitfo"


def send_invitations(
    coach_id: str, job_id: str, *, row_ids: Optional[List[str]] = None
) -> Dict[str, Any]:
    """Mint claim codes for imported rows; email when a real address exists.

    Rows without email still get a code the coach can copy/share manually.
    Resending reuses an existing invite_code (entitlement already exists).
    """
    from app.services import coaching_emails

    job = get_migration_job(coach_id, job_id)
    coach = _coach_display(coach_id)
    supa = get_coaching_supabase()

    wanted = set(row_ids or [])
    sent = 0
    minted = 0
    skipped = 0
    codes: List[Dict[str, Any]] = []
    for row in job["rows"]:
        if wanted and str(row["id"]) not in wanted:
            continue
        if row.get("validation_status") != "imported" or not row.get("client_id"):
            skipped += 1
            continue
        normalized = row.get("normalized") or {}
        if not isinstance(normalized, dict):
            normalized = {}
        entitlement_email = _entitlement_email_for_row(coach_id, row, normalized)
        can_email = (
            "@import.fitfo" not in entitlement_email
            and _EMAIL_RE.match(entitlement_email) is not None
        )
        client_name = str(normalized.get("name") or "").strip() or "Client"

        code = row.get("invite_code")
        if not code:
            code = _unique_claim_code()
            # Reuse an unclaimed entitlement for this client if one already exists.
            existing = (
                supa.table("coaching_entitlements")
                .select("id, claim_code")
                .eq("coach_id", coach_id)
                .eq("client_id", row["client_id"])
                .not_.is_("claim_code", "null")
                .is_("claimed_at", "null")
                .limit(1)
                .execute()
                .data
                or []
            )
            if existing and existing[0].get("claim_code"):
                code = existing[0]["claim_code"]
            else:
                supa.table("coaching_entitlements").insert(
                    {
                        "coach_id": coach_id,
                        "client_id": row["client_id"],
                        "email": entitlement_email,
                        "access_active": True,
                        "status": "active",
                        "claim_code": code,
                        "granted_at": "now()",
                    }
                ).execute()
            minted += 1

        ok = False
        if can_email:
            ok = bool(
                coaching_emails.send_migration_invite_email(
                    to_email=entitlement_email,
                    client_name=client_name,
                    coach_name=coach,
                    access_code=code,
                )
            )
            if ok:
                sent += 1

        # Always stamp invite_code so the coach can copy codes without email.
        supa.table("coaching_migration_rows").update(
            {
                "invite_code": code,
                **({"invited_at": "now()"} if ok or not can_email else {}),
            }
        ).eq("id", row["id"]).execute()

        codes.append(
            {
                "row_id": str(row["id"]),
                "client_id": str(row["client_id"]),
                "name": client_name,
                "email": entitlement_email if can_email else None,
                "claim_code": code,
                "claim_code_display": _format_claim_code_display(str(code)),
                "email_sent": ok,
            }
        )

    refreshed = get_migration_job(coach_id, job_id)
    invited_total = sum(1 for r in refreshed["rows"] if r.get("invite_code"))
    supa.table("coaching_migration_jobs").update(
        {"invited_rows": invited_total, "updated_at": "now()"}
    ).eq("id", job_id).execute()

    return {
        "sent": sent,
        "minted": minted,
        "skipped": skipped,
        "invited_rows": invited_total,
        "codes": codes,
    }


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
