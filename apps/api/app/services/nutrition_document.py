"""Structured nutrition plan document — deterministic shape, probabilistic content.

Coaches see a fixed UI schema (profile snapshot, macro table, four sections).
LLM fills the content; we normalize, render markdown for mobile, and parse legacy
markdown when older rows lack ``nutrition_document``.
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Mapping, Optional, Sequence

DOCUMENT_VERSION = 1

SECTION_ORDER = (
    "meal_structure",
    "training_days",
    "grocery_ideas",
    "adherence",
)

SECTION_TITLES = {
    "meal_structure": "Meal Structure",
    "training_days": "Training Day Guidance",
    "grocery_ideas": "Grocery Staples",
    "adherence": "Adherence Tips",
}

LLM_SYSTEM_PROMPT = """You write practical, non-medical fitness nutrition plans for FitFo coaching.

Return JSON ONLY with this exact top-level shape (all keys required):
{
  "version": 1,
  "title": string,
  "subtitle": string|null,
  "client_snapshot": [{"label": string, "value": string}],
  "macro_table": {
    "title": "Daily Macro Targets (Starting Point)",
    "rows": [{"macro": string, "amount": string, "notes": string|null}]
  },
  "sections": [
    {"id": "meal_structure", "title": "Meal Structure", "blocks": Block[]},
    {"id": "training_days", "title": "Training Day Guidance", "blocks": Block[]},
    {"id": "grocery_ideas", "title": "Grocery Staples", "blocks": Block[]},
    {"id": "adherence", "title": "Adherence Tips", "blocks": Block[]}
  ],
  "disclaimer": string
}

Block = {"type": "paragraph", "text": string} OR {"type": "bullets", "items": string[]}

Rules:
- Use the supplied client context and starting macro estimates.
- client_snapshot: 6-12 concise label/value rows from intake (Goal, Experience, Training, Equipment, weight, height, restrictions, etc.).
- macro_table.rows: include Calories, Protein, Carbohydrates, Fat (and Water if useful). amounts include units.
- sections: exactly four entries in the order above; blocks are specific and actionable.
- Respect food restrictions and injuries. No diagnoses, treatment, or outcome promises.
- disclaimer: one short sentence that this is general fitness guidance, not medical advice.
- Do not mention AI.
"""


def _clean_text(value: Any, *, limit: int = 2000) -> str:
    return str(value or "").strip()[:limit]


def _normalize_blocks(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    blocks: List[Dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, Mapping):
            continue
        block_type = str(item.get("type") or "").strip().lower()
        if block_type == "paragraph":
            text = _clean_text(item.get("text"), limit=1200)
            if text:
                blocks.append({"type": "paragraph", "text": text})
        elif block_type == "bullets":
            items = [
                _clean_text(entry, limit=400)
                for entry in (item.get("items") if isinstance(item.get("items"), list) else [])
                if _clean_text(entry)
            ][:12]
            if items:
                blocks.append({"type": "bullets", "items": items})
    return blocks


def _normalize_snapshot(raw: Any) -> List[Dict[str, str]]:
    if not isinstance(raw, list):
        return []
    rows: List[Dict[str, str]] = []
    for item in raw:
        if not isinstance(item, Mapping):
            continue
        label = _clean_text(item.get("label"), limit=80)
        value = _clean_text(item.get("value"), limit=500)
        if label and value:
            rows.append({"label": label, "value": value})
    return rows[:16]


def _normalize_macro_table(raw: Any, targets: Optional[Mapping[str, Any]] = None) -> Dict[str, Any]:
    table = raw if isinstance(raw, Mapping) else {}
    title = _clean_text(table.get("title"), limit=120) or "Daily Macro Targets (Starting Point)"
    rows: List[Dict[str, Any]] = []
    if isinstance(table.get("rows"), list):
        for row in table["rows"]:
            if not isinstance(row, Mapping):
                continue
            macro = _clean_text(row.get("macro"), limit=40)
            amount = _clean_text(row.get("amount"), limit=80)
            if macro and amount:
                notes = _clean_text(row.get("notes"), limit=300) or None
                rows.append({"macro": macro, "amount": amount, "notes": notes})
    if not rows and targets:
        rows = _macro_rows_from_targets(targets)
    return {"title": title, "rows": rows[:8]}


def _macro_rows_from_targets(targets: Mapping[str, Any]) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    calories = targets.get("calories")
    if calories:
        maintenance = targets.get("maintenance_calories")
        notes = None
        if maintenance:
            try:
                delta = int(calories) - int(maintenance)
                notes = f"Starting point vs ~{int(maintenance)} kcal maintenance ({delta:+d} kcal)"
            except (TypeError, ValueError):
                pass
        rows.append({"macro": "Calories", "amount": f"~{int(calories)} kcal", "notes": notes})
    for key, label in (
        ("protein_g", "Protein"),
        ("carbs_g", "Carbohydrates"),
        ("fat_g", "Fat"),
        ("water_oz", "Water"),
    ):
        value = targets.get(key)
        if value is not None:
            suffix = "oz" if key == "water_oz" else "g"
            rows.append({"macro": label, "amount": f"~{int(value)} {suffix}", "notes": None})
    return rows


def _normalize_sections(raw: Any) -> List[Dict[str, Any]]:
    by_id: Dict[str, Mapping[str, Any]] = {}
    if isinstance(raw, list):
        for item in raw:
            if isinstance(item, Mapping):
                section_id = str(item.get("id") or "").strip()
                if section_id:
                    by_id[section_id] = item

    sections: List[Dict[str, Any]] = []
    for section_id in SECTION_ORDER:
        source = by_id.get(section_id, {})
        blocks = _normalize_blocks(source.get("blocks"))
        title = _clean_text(source.get("title"), limit=80) or SECTION_TITLES[section_id]
        sections.append({"id": section_id, "title": title, "blocks": blocks})
    return sections


def normalize_document(
    raw: Optional[Mapping[str, Any]],
    *,
    targets: Optional[Mapping[str, Any]] = None,
    fallback_title: str = "Nutrition Plan",
) -> Dict[str, Any]:
    """Coerce LLM/legacy input into the canonical document shape."""
    raw = raw if isinstance(raw, Mapping) else {}
    title = _clean_text(raw.get("title"), limit=160) or fallback_title
    subtitle = _clean_text(raw.get("subtitle"), limit=120) or None
    snapshot = _normalize_snapshot(raw.get("client_snapshot"))
    macro_table = _normalize_macro_table(raw.get("macro_table"), targets=targets)
    sections = _normalize_sections(raw.get("sections"))
    disclaimer = _clean_text(
        raw.get("disclaimer"),
        limit=400,
    ) or "General fitness nutrition guidance — not medical advice."

    return {
        "version": DOCUMENT_VERSION,
        "title": title,
        "subtitle": subtitle,
        "client_snapshot": snapshot,
        "macro_table": macro_table,
        "sections": sections,
        "disclaimer": disclaimer,
    }


def document_from_snapshot(
    snapshot: Mapping[str, Any],
    targets: Mapping[str, Any],
    *,
    client_name: str = "Client",
) -> Dict[str, Any]:
    """Deterministic intake-based document when LLM is unavailable."""
    profile = snapshot.get("profile") if isinstance(snapshot.get("profile"), dict) else {}
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}

    def _join_list(value: Any) -> str:
        if isinstance(value, list):
            return ", ".join(str(v).strip() for v in value if str(v).strip())
        return _clean_text(value)

    snapshot_rows: List[Dict[str, str]] = []
    if intake.get("primary_goal"):
        snapshot_rows.append({"label": "Goal", "value": _clean_text(intake.get("primary_goal"))})
    if profile.get("experience_level") or intake.get("experience_level"):
        snapshot_rows.append(
            {
                "label": "Experience",
                "value": _clean_text(profile.get("experience_level") or intake.get("experience_level")),
            }
        )
    training_days = _join_list(intake.get("training_days"))
    sessions = intake.get("time_per_session")
    if training_days or sessions:
        parts = []
        if training_days:
            parts.append(training_days)
        if sessions:
            parts.append(f"~{sessions} min sessions")
        snapshot_rows.append({"label": "Training", "value": ", ".join(parts)})
    equipment = _join_list(intake.get("equipment") or profile.get("available_equipment"))
    if equipment:
        snapshot_rows.append({"label": "Equipment", "value": equipment})
    weight = profile.get("current_weight_lbs") or profile.get("onboarding_weight_lbs")
    if weight:
        snapshot_rows.append({"label": "Current weight", "value": f"{weight} lbs"})
    height = profile.get("height_inches")
    if height:
        snapshot_rows.append({"label": "Height", "value": f'{height}"'})
    restrictions = _join_list(intake.get("food_restrictions"))
    if restrictions:
        snapshot_rows.append({"label": "Food restrictions", "value": restrictions})

    calories = targets.get("calories")
    protein = targets.get("protein_g")
    carbs = targets.get("carbs_g")
    fat = targets.get("fat_g")

    return normalize_document(
        {
            "title": f"Nutrition Plan for {client_name}",
            "subtitle": None,
            "client_snapshot": snapshot_rows,
            "macro_table": {"title": "Daily Macro Targets (Starting Point)", "rows": _macro_rows_from_targets(targets)},
            "sections": [
                {
                    "id": "meal_structure",
                    "title": SECTION_TITLES["meal_structure"],
                    "blocks": [
                        {
                            "type": "paragraph",
                            "text": (
                                f"Build {targets.get('meals_per_day') or 3}–4 meals around a protein source, "
                                "vegetables or fruit, carbohydrates that match training days, and healthy fats. "
                                "Split protein evenly across meals."
                            ),
                        },
                        {
                            "type": "bullets",
                            "items": [
                                f"Daily starting point: ~{calories} kcal, {protein}g protein, {carbs}g carbs, {fat}g fat"
                                if calories and protein and carbs and fat
                                else "Use the macro targets above as your starting point.",
                                "Include a carb-containing meal before or after training on workout days.",
                            ],
                        },
                    ],
                },
                {
                    "id": "training_days",
                    "title": SECTION_TITLES["training_days"],
                    "blocks": [
                        {
                            "type": "paragraph",
                            "text": "On training days, bias carbohydrates around your session. On rest days, keep protein and produce steady and adjust carbs to hunger and activity.",
                        }
                    ],
                },
                {
                    "id": "grocery_ideas",
                    "title": SECTION_TITLES["grocery_ideas"],
                    "blocks": [
                        {
                            "type": "bullets",
                            "items": [
                                "Lean proteins (chicken, fish, Greek yogurt, eggs, tofu/tempeh if vegetarian)",
                                "Rice, oats, potatoes, fruit for training-day carbs",
                                "Olive oil, nuts, avocado for fats",
                            ],
                        }
                    ],
                },
                {
                    "id": "adherence",
                    "title": SECTION_TITLES["adherence"],
                    "blocks": [
                        {
                            "type": "bullets",
                            "items": [
                                "Weigh protein portions first — it's the hardest macro to recover if you miss it.",
                                "Prep one protein + carb staple for the week to reduce decision fatigue.",
                                "Adjust portions weekly based on scale trend and gym performance, not day-to-day noise.",
                            ],
                        }
                    ],
                },
            ],
            "disclaimer": "General fitness nutrition guidance — not medical advice.",
        },
        targets=targets,
        fallback_title=f"Nutrition Plan for {client_name}",
    )


def render_markdown(document: Mapping[str, Any]) -> str:
    """Render the canonical document to markdown for mobile clients."""
    doc = normalize_document(document)
    lines: List[str] = [f"# {doc['title']}"]
    if doc.get("subtitle"):
        lines.append(f'"{doc["subtitle"]}"')
    lines.append("")

    if doc["client_snapshot"]:
        for row in doc["client_snapshot"]:
            lines.append(f"- **{row['label']}:** {row['value']}")
        lines.append("")

    macro = doc["macro_table"]
    lines.append(f"## {macro['title']}")
    lines.append("")
    lines.append("| Macro | Amount | Notes |")
    lines.append("|-------|--------|-------|")
    for row in macro.get("rows") or []:
        notes = row.get("notes") or ""
        lines.append(f"| {row['macro']} | {row['amount']} | {notes} |")
    lines.append("")

    for section in doc["sections"]:
        if not section.get("blocks"):
            continue
        lines.append(f"## {section['title']}")
        lines.append("")
        for block in section["blocks"]:
            if block["type"] == "paragraph":
                lines.append(block["text"])
                lines.append("")
            elif block["type"] == "bullets":
                for item in block["items"]:
                    lines.append(f"- {item}")
                lines.append("")

    lines.append(f"_{doc['disclaimer']}_")
    return "\n".join(lines).strip()


def _parse_bullet_line(line: str) -> Optional[Dict[str, str]]:
    match = re.match(r"^[-*]\s+\*\*(.+?):\*\*\s*(.+)$", line.strip())
    if match:
        return {"label": match.group(1).strip(), "value": match.group(2).strip()}
    match = re.match(r"^[-*]\s+(.+?):\s+(.+)$", line.strip())
    if match and len(match.group(1)) < 40:
        return {"label": match.group(1).strip(), "value": match.group(2).strip()}
    return None


def parse_legacy_markdown(
    markdown: str,
    *,
    targets: Optional[Mapping[str, Any]] = None,
    fallback_title: str = "Nutrition Plan",
) -> Dict[str, Any]:
    """Best-effort parse of legacy freeform markdown into the canonical document."""
    text = (markdown or "").strip()
    if not text:
        return normalize_document({}, targets=targets, fallback_title=fallback_title)

    lines = text.splitlines()
    title = fallback_title
    subtitle: Optional[str] = None
    if lines and lines[0].startswith("# "):
        title = lines[0][2:].strip()
        lines = lines[1:]

    snapshot: List[Dict[str, str]] = []
    macro_rows: List[Dict[str, Any]] = []
    macro_title = "Daily Macro Targets (Starting Point)"
    sections: List[Dict[str, Any]] = []
    disclaimer = "General fitness nutrition guidance — not medical advice."

    current_section: Optional[Dict[str, Any]] = None
    in_macro_table = False

    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("# "):
            if current_section:
                sections.append(current_section)
            current_section = {
                "id": f"section_{len(sections)}",
                "title": line[2:].strip(),
                "blocks": [],
            }
            in_macro_table = False
            continue
        if line.startswith("## "):
            heading = line[3:].strip()
            if current_section:
                sections.append(current_section)
            if "macro" in heading.lower():
                current_section = None
                in_macro_table = True
                macro_title = heading
            else:
                in_macro_table = False
                section_id = SECTION_ORDER[min(len(sections), len(SECTION_ORDER) - 1)]
                current_section = {"id": section_id, "title": heading, "blocks": []}
            continue
        if line.startswith("|") and in_macro_table:
            if line.lower().startswith("| macro") or line.startswith("|---"):
                continue
            cells = [cell.strip() for cell in line.strip("|").split("|")]
            if len(cells) >= 2:
                macro_rows.append(
                    {
                        "macro": cells[0],
                        "amount": cells[1],
                        "notes": cells[2] if len(cells) > 2 and cells[2] else None,
                    }
                )
            continue
        if line.startswith("_") and line.endswith("_"):
            disclaimer = line.strip("_").strip()
            continue

        bullet_row = _parse_bullet_line(line)
        if bullet_row and not current_section:
            snapshot.append(bullet_row)
            continue

        if current_section is not None:
            blocks: List[Dict[str, Any]] = current_section["blocks"]
            if line.startswith(("-", "*")):
                item = line.lstrip("-* ").strip()
                if blocks and blocks[-1]["type"] == "bullets":
                    blocks[-1]["items"].append(item)
                else:
                    blocks.append({"type": "bullets", "items": [item]})
            else:
                blocks.append({"type": "paragraph", "text": line})

    if current_section:
        sections.append(current_section)

    # Map generic section ids to canonical order when we have enough sections.
    normalized_sections: List[Dict[str, Any]] = []
    for index, section in enumerate(sections):
        section_id = SECTION_ORDER[index] if index < len(SECTION_ORDER) else f"extra_{index}"
        normalized_sections.append(
            {
                "id": section_id,
                "title": section.get("title") or SECTION_TITLES.get(section_id, "Notes"),
                "blocks": _normalize_blocks(section.get("blocks")),
            }
        )

    return normalize_document(
        {
            "title": title,
            "subtitle": subtitle,
            "client_snapshot": snapshot,
            "macro_table": {
                "title": macro_title if macro_rows else "Daily Macro Targets (Starting Point)",
                "rows": macro_rows,
            }
            if macro_rows
            else {"title": "Daily Macro Targets (Starting Point)", "rows": []},
            "sections": normalized_sections,
            "disclaimer": disclaimer,
        },
        targets=targets,
        fallback_title=title,
    )


def resolve_document(
    *,
    stored_document: Optional[Mapping[str, Any]],
    markdown: Optional[str],
    snapshot: Optional[Mapping[str, Any]] = None,
    targets: Optional[Mapping[str, Any]] = None,
    client_name: str = "Client",
) -> Dict[str, Any]:
    """Pick the best available document for coach UI."""
    if stored_document and isinstance(stored_document, Mapping):
        doc = normalize_document(stored_document, targets=targets)
        if doc["client_snapshot"] or any(section["blocks"] for section in doc["sections"]):
            return doc
    md = (markdown or "").strip()
    if md:
        return parse_legacy_markdown(md, targets=targets, fallback_title=f"Nutrition Plan for {client_name}")
    if snapshot and targets:
        return document_from_snapshot(snapshot, targets, client_name=client_name)
    return normalize_document({}, targets=targets, fallback_title=f"Nutrition Plan for {client_name}")
