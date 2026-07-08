"""Bucket fingerprinting: identical parameter buckets share one Culin generate.

Per the locked direction: "Identical parameter buckets -> one Culin generate,
fan-out (shared menus OK)." The fingerprint intentionally excludes
`client_id` — two different clients with the same rounded macros, the same
restriction set, and the same slot multiset land in the same bucket and
receive the same generated recipes.
"""

import hashlib
import json
from typing import Dict, Iterable, List, Tuple

from app.config import ALLOWLIST_VERSION, GOALS_POLICY_VERSION, PROMPT_VERSION

CALORIE_BUCKET_WIDTH = 50
PROTEIN_BUCKET_WIDTH = 10


def _round_to(value: float, width: int) -> int:
    return int(round(float(value) / width) * width)


def normalize_restrictions(restrictions: Iterable[str], health_conditions: Iterable[str]) -> Tuple[str, ...]:
    values = {str(r).strip().lower() for r in (list(restrictions) + list(health_conditions)) if str(r).strip()}
    return tuple(sorted(values))


def slot_multiset(slots: Iterable[str]) -> Tuple[str, ...]:
    return tuple(sorted(str(s).strip().lower() for s in slots))


def bucket_fingerprint(
    *,
    calories: float,
    protein_g: float,
    restrictions: Iterable[str],
    health_conditions: Iterable[str],
    slots: Iterable[str],
) -> str:
    """Stable fingerprint for a (targets, restrictions, slots) cohort.

    Deliberately does NOT take client_id or day/date — same-shaped days
    across different clients (and different days for the same client) share
    a bucket and therefore a single LLM generate.
    """
    payload = {
        "calories_bucket": _round_to(calories, CALORIE_BUCKET_WIDTH),
        "protein_bucket": _round_to(protein_g, PROTEIN_BUCKET_WIDTH),
        "restrictions": normalize_restrictions(restrictions, health_conditions),
        "slots": slot_multiset(slots),
        "goals_policy_version": GOALS_POLICY_VERSION,
        "prompt_version": PROMPT_VERSION,
        "allowlist_version": ALLOWLIST_VERSION,
    }
    blob = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def group_by_bucket(items: List[dict]) -> Dict[str, List[dict]]:
    """Group a flat list of {"fingerprint": ..., ...} dicts by fingerprint,
    preserving insertion order (first-seen bucket order) for deterministic
    processing and progress reporting."""
    buckets: Dict[str, List[dict]] = {}
    for item in items:
        buckets.setdefault(item["fingerprint"], []).append(item)
    return buckets
