from __future__ import annotations

import copy
import json
from functools import lru_cache
from pathlib import Path
from typing import Any, Mapping

from .contracts import TemplateNotFoundError

_SEED_PATH = Path(__file__).resolve().parent / "data" / "templates.v1.json"


@lru_cache(maxsize=1)
def load_seed() -> dict[str, Any]:
    payload = json.loads(_SEED_PATH.read_text(encoding="utf-8"))
    if payload.get("schema_version") != "community30_templates_v1":
        raise RuntimeError("unsupported_community_template_schema")
    templates = payload.get("templates")
    if not isinstance(templates, list) or len(templates) != 20:
        raise RuntimeError("community_template_seed_must_contain_20_templates")
    return payload


def list_templates() -> list[dict[str, Any]]:
    return copy.deepcopy(load_seed()["templates"])


def exercise_catalog() -> dict[str, dict[str, Any]]:
    return copy.deepcopy(load_seed()["exercise_catalog"])


def get_template(template_id: str) -> dict[str, Any]:
    for template in load_seed()["templates"]:
        if template.get("id") == template_id and template.get("is_active") is True:
            return copy.deepcopy(template)
    raise TemplateNotFoundError(f"no_valid_template:{template_id}")


def template_seed_rows() -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for template in load_seed()["templates"]:
        rows.append(
            {
                "id": template["id"],
                "template_code": template["template_code"],
                "split_code": template["split_code"],
                "template_family": template["template_family"],
                "name": template["name"],
                "description": template["description"],
                "training_days_per_week": template["training_days_per_week"],
                "version": template["version"],
                "is_active": template["is_active"],
                "template_data": template,
                "created_at": template["created_at"],
                "updated_at": template["updated_at"],
            }
        )
    return rows


def validate_template_equipment(
    template: Mapping[str, Any], allowed_equipment: set[str]
) -> bool:
    for day in template.get("days") or []:
        for exercise in day.get("exercises") or []:
            if not set(exercise.get("equipment_requirements") or []).issubset(
                allowed_equipment
            ):
                return False
    return True

