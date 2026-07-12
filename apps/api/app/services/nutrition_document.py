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

LLM_SYSTEM_PROMPT = """You write practical, non-medical fitness nutrition plans for FitFo coaching. The client must be able to cook and grocery-shop directly from this plan — every meal names real foods with exact amounts, never food categories.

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
  "meals": [{"name": string, "foods": string[], "notes": string|null}],
  "shopping_list": [{"item": string, "quantity": number, "unit": string}],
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
- dietary_profile is NON-NEGOTIABLE: if the client is vegetarian, vegan, pescatarian, halal, kosher, or lists restrictions/allergies, every meal AND the shopping list must comply. Never include a restricted food.
- client_snapshot: 6-12 concise label/value rows from intake (Goal, Experience, Training, Diet, Equipment, weight, height, etc.). Include a "Diet" row when a dietary pattern or restriction exists.
- macro_table.rows: include Calories, Protein, Carbohydrates, Fat (and Water if useful). amounts include units.
- meals: one full day of eating, 3-6 named meals (Breakfast, Lunch, Snack, Dinner, ...). Each meal has 3-6 foods, and EVERY food is a specific item with an exact portion: "200 g chicken breast", "80 g dry jasmine rice", "1 tbsp olive oil", "170 g Greek yogurt (0% Fage)". Never write categories like "protein + carbs" or "complex carbohydrates". Each meal's notes states its approximate macros, e.g. "~620 kcal · 45g protein · 70g carbs · 15g fat". Meal macros must sum to within ~5% of the daily targets.
- shopping_list: REQUIRED — everything needed to cook the meals for ONE FULL WEEK (7 days), consolidated per item in purchasable quantities (e.g. {"item": "chicken breast", "quantity": 3, "unit": "lb"}, {"item": "jasmine rice", "quantity": 2, "unit": "lb"}, {"item": "eggs", "quantity": 24, "unit": "each"}). Use units: gram, kilogram, ounce, pound, cup, tablespoon, teaspoon, liter, milliliter, each. 15-30 items.
- sections: exactly four entries in the order above; blocks are specific and actionable (do not repeat the meals list verbatim). Section text must be plain sentences or simple bullets — no markdown syntax like **, tables, or pipes inside strings.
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


_MEAL_NAME_HINTS = (
    "breakfast",
    "lunch",
    "dinner",
    "snack",
    "pre-workout",
    "post-workout",
    "pre workout",
    "post workout",
    "morning",
    "afternoon",
    "evening",
)


def _title_case_meal(name: str) -> str:
    cleaned = re.sub(r"\s+", " ", name.strip())
    if not cleaned:
        return "Meal"
    return cleaned.title()


def _parse_meal_foods(value: str) -> List[str]:
    parts = re.split(r"[,;•]+|\s+and\s+", value)
    foods = [_clean_text(part, limit=120) for part in parts if _clean_text(part)]
    return foods[:8]


def _parse_meal_from_text(text: str) -> Optional[Dict[str, Any]]:
    line = _clean_text(text, limit=500)
    if not line:
        return None
    bold = re.match(r"^\*\*(.+?)\*\*:?\s*(.+)$", line)
    if bold:
        name = _title_case_meal(bold.group(1))
        foods = _parse_meal_foods(bold.group(2))
        if foods:
            return {"name": name, "foods": foods, "notes": None}
    for sep in (":", "—", "–", "-"):
        if sep in line:
            left, right = line.split(sep, 1)
            left_key = left.strip().lower()
            if any(hint in left_key for hint in _MEAL_NAME_HINTS) or len(left.strip()) < 24:
                foods = _parse_meal_foods(right)
                if foods:
                    return {"name": _title_case_meal(left), "foods": foods, "notes": None}
    return None


def _normalize_meals(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    meals: List[Dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, Mapping):
            continue
        name = _title_case_meal(_clean_text(item.get("name"), limit=60))
        foods = [
            _clean_text(entry, limit=120)
            for entry in (item.get("foods") if isinstance(item.get("foods"), list) else [])
            if _clean_text(entry)
        ][:8]
        notes = _clean_text(item.get("notes"), limit=200) or None
        if name and foods:
            meals.append({"name": name, "foods": foods, "notes": notes})
    return meals[:6]


def _infer_meals_from_sections(sections: Sequence[Mapping[str, Any]]) -> List[Dict[str, Any]]:
    meals: List[Dict[str, Any]] = []
    for section in sections:
        if str(section.get("id") or "") != "meal_structure":
            continue
        for block in section.get("blocks") or []:
            if not isinstance(block, Mapping):
                continue
            if block.get("type") == "bullets":
                for item in block.get("items") or []:
                    parsed = _parse_meal_from_text(str(item))
                    if parsed:
                        meals.append(parsed)
            elif block.get("type") == "paragraph":
                parsed = _parse_meal_from_text(str(block.get("text") or ""))
                if parsed:
                    meals.append(parsed)
    return meals[:6]


def _default_meals_from_targets(
    targets: Mapping[str, Any],
    *,
    restrictions: str = "",
) -> List[Dict[str, Any]]:
    protein = targets.get("protein_g")
    meals_per_day = targets.get("meals_per_day") or 3
    try:
        meals_per_day = max(3, min(int(meals_per_day), 5))
    except (TypeError, ValueError):
        meals_per_day = 3
    vegetarian = "vegetarian" in restrictions.lower() or "vegan" in restrictions.lower()
    protein_main = "tofu or tempeh" if vegetarian else "chicken breast or fish"
    eggs = "tofu scramble" if vegetarian else "2 eggs"
    meals: List[Dict[str, Any]] = [
        {
            "name": "Breakfast",
            "foods": [eggs, "Greek yogurt or protein shake", "fruit or oats"],
            "notes": "Hit ~25–35g protein" if protein else None,
        },
        {
            "name": "Lunch",
            "foods": [f"6 oz {protein_main}", "rice or potatoes", "vegetables"],
            "notes": None,
        },
        {
            "name": "Dinner",
            "foods": [f"6 oz {protein_main}", "salad or roasted vegetables", "olive oil or avocado"],
            "notes": None,
        },
    ]
    if meals_per_day >= 4:
        meals.append(
            {
                "name": "Snack",
                "foods": ["protein bar or shake", "nuts or fruit"],
                "notes": "Use on training days or between meals",
            }
        )
    return meals


def _normalize_shopping_list(raw: Any) -> List[Dict[str, Any]]:
    """Purchasable grocery rows: {item, quantity, unit}. Quantity optional."""
    if not isinstance(raw, list):
        return []
    rows: List[Dict[str, Any]] = []
    for entry in raw:
        if isinstance(entry, str):
            item = _clean_text(entry, limit=120)
            if item:
                rows.append({"item": item, "quantity": None, "unit": None})
            continue
        if not isinstance(entry, Mapping):
            continue
        item = _clean_text(entry.get("item") or entry.get("name"), limit=120)
        if not item:
            continue
        try:
            quantity = float(entry.get("quantity") or entry.get("amount"))
            quantity = quantity if quantity > 0 else None
        except (TypeError, ValueError):
            quantity = None
        unit = _clean_text(entry.get("unit"), limit=24) or None
        rows.append({"item": item, "quantity": quantity, "unit": unit})
    return rows[:40]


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
    meals = _normalize_meals(raw.get("meals"))
    if not meals:
        meals = _infer_meals_from_sections(sections)
    if not meals and targets:
        restrictions = ""
        snapshot_raw = raw.get("client_snapshot")
        if isinstance(snapshot_raw, list):
            for row in snapshot_raw:
                if isinstance(row, Mapping) and str(row.get("label") or "").lower() == "food restrictions":
                    restrictions = str(row.get("value") or "")
        meals = _default_meals_from_targets(targets, restrictions=restrictions)
    disclaimer = _clean_text(
        raw.get("disclaimer"),
        limit=400,
    ) or "General fitness nutrition guidance — not medical advice."

    document = {
        "version": DOCUMENT_VERSION,
        "title": title,
        "subtitle": subtitle,
        "client_snapshot": snapshot,
        "macro_table": macro_table,
        "meals": meals,
        "shopping_list": _normalize_shopping_list(raw.get("shopping_list")),
        "sections": sections,
        "disclaimer": disclaimer,
    }
    shopping_list_url = _clean_text(raw.get("shopping_list_url"), limit=600)
    if shopping_list_url.startswith("http"):
        document["shopping_list_url"] = shopping_list_url
    return document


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

    if doc.get("meals"):
        lines.append(f"## {SECTION_TITLES['meal_structure']}")
        lines.append("")
        for meal in doc["meals"]:
            lines.append(f"### {meal['name']}")
            for food in meal.get("foods") or []:
                lines.append(f"- {food}")
            if meal.get("notes"):
                lines.append(f"_{meal['notes']}_")
            lines.append("")

    if doc.get("shopping_list"):
        lines.append("## Weekly Shopping List")
        lines.append("")
        for row in doc["shopping_list"]:
            quantity = row.get("quantity")
            unit = row.get("unit") or ""
            if quantity:
                amount = f"{quantity:g} {unit}".strip()
                lines.append(f"- {row['item']} — {amount}")
            else:
                lines.append(f"- {row['item']}")
        if doc.get("shopping_list_url"):
            lines.append("")
            lines.append(f"[🛒 Order everything on Instacart]({doc['shopping_list_url']})")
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
    parsed_meals: List[Dict[str, Any]] = []
    current_meal: Optional[Dict[str, Any]] = None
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
            if current_meal:
                parsed_meals.append(current_meal)
                current_meal = None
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
        if line.startswith("### "):
            if current_meal:
                parsed_meals.append(current_meal)
            current_meal = {"name": _title_case_meal(line[4:].strip()), "foods": [], "notes": None}
            in_macro_table = False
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
        if bullet_row and not current_section and not current_meal:
            snapshot.append(bullet_row)
            continue

        if current_meal is not None:
            if line.startswith(("-", "*")):
                item = line.lstrip("-* ").strip()
                if item:
                    current_meal["foods"].append(item)
            elif line.startswith("_") and line.endswith("_"):
                current_meal["notes"] = line.strip("_").strip()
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
    if current_meal:
        parsed_meals.append(current_meal)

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
            "meals": parsed_meals,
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
        if doc["meals"] or doc["client_snapshot"] or any(section["blocks"] for section in doc["sections"]):
            return doc
    md = (markdown or "").strip()
    if md:
        return parse_legacy_markdown(md, targets=targets, fallback_title=f"Nutrition Plan for {client_name}")
    if snapshot and targets:
        return document_from_snapshot(snapshot, targets, client_name=client_name)
    return normalize_document({}, targets=targets, fallback_title=f"Nutrition Plan for {client_name}")
