"""Core /plans job processing: skeleton fill + bucketing + cost-aware generation.

This module is deliberately dependency-injected (culin/layer1/memo callables
are parameters with real defaults) so the whole flow can be unit-tested with
fakes — no network, no DB required. See tests/test_plan_worker.py.

Flow (mirrors the plan's "Plans flow (cost-aware)" section):
  1. Resolve per-client daily targets (supplied or computed); policy
     mismatches become a client-level error, not a job-level failure.
  2. Split each day's targets onto that day's existing meals[] by slot
     weight — never add/remove meals.
  3. Bucket (client, day) work items by fingerprint (targets + restrictions
     + slot multiset), not by client_id.
  4. Generate once per unique bucket (memo -> Culin -> Layer1 score/repair
     -> regenerate-once-if-unresolved -> fallback template), bounded by a
     hard per-job LLM call budget.
  5. Fan out the bucket's recipes onto every member, preserving client_id/
     meal_id.
  6. Return the same tree FitFo sent, meals filled in, plus errors[] for any
     client/day that couldn't be completed — one bad client/day never wipes
     the batch.
"""

import logging
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Tuple

from app.allowlist import build_allowlist, repair_recipe, resolve_coverage_ok, score_recipe
from app.bucketing import bucket_fingerprint
from app.config import (
    ALLOWLIST_VERSION,
    BUCKET_MEMO_TTL_HOURS,
    MAX_REGENERATE_ATTEMPTS_PER_BUCKET,
    PROMPT_VERSION,
)
from app.culin_client import CulinGenerationError, GeneratedRecipe, SlotSpec, generate_recipes
from app.fallback import fallback_recipe
from app.goals import GoalsPolicyMismatch, resolve_client_targets, split_across_meal_slots
from app.layer1_client import Layer1Error
from app.schemas import ClientRequest

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Dependency seams (overridable in tests)
# ---------------------------------------------------------------------------

CulinFn = Callable[..., List[GeneratedRecipe]]
ScoreFn = Callable[..., Any]
RepairFn = Callable[..., Any]
AllowlistFn = Callable[..., List[str]]
MemoGetFn = Callable[[str], Optional[List[Dict[str, Any]]]]
MemoPutFn = Callable[..., None]
ProgressFn = Callable[[Dict[str, Any]], None]


@dataclass
class WorkItem:
    """One (client, day) unit of work: needs a bucket's recipes fanned onto it."""

    client_id: str
    week_start: str
    day: str
    fingerprint: str
    day_targets: Dict[str, float]
    slots: List[str]
    meals: List[Dict[str, Any]]  # raw {meal_id, slot, notes} dicts


@dataclass
class JobOutcome:
    status: str  # completed | partial | failed
    clients: List[Dict[str, Any]] = field(default_factory=list)
    errors: List[Dict[str, Any]] = field(default_factory=list)
    llm_calls_used: int = 0


class PlanRunner:
    def __init__(
        self,
        *,
        llm_calls_budget: int,
        culin_fn: CulinFn = generate_recipes,
        score_fn: ScoreFn = score_recipe,
        repair_fn: RepairFn = repair_recipe,
        allowlist_fn: AllowlistFn = build_allowlist,
        memo_get: Optional[MemoGetFn] = None,
        memo_put: Optional[MemoPutFn] = None,
        progress_cb: Optional[ProgressFn] = None,
    ):
        self.llm_calls_budget = llm_calls_budget
        self.llm_calls_used = 0
        self.culin_fn = culin_fn
        self.score_fn = score_fn
        self.repair_fn = repair_fn
        self.allowlist_fn = allowlist_fn
        self.memo_get = memo_get or (lambda fp: None)
        self.memo_put = memo_put or (lambda *a, **k: None)
        self.progress_cb = progress_cb or (lambda p: None)
        self.errors: List[Dict[str, Any]] = []

    # -- step 1+2: resolve targets, split onto meals, build work items ----

    def _build_work_items(self, clients: List[ClientRequest]) -> List[WorkItem]:
        items: List[WorkItem] = []
        for client in clients:
            try:
                targets = resolve_client_targets(client)
            except GoalsPolicyMismatch as exc:
                self.errors.append({"client_id": client.client_id, "stage": "goals", "detail": str(exc)})
                continue

            if not client.weekly_programs:
                self.errors.append(
                    {"client_id": client.client_id, "stage": "input", "detail": "no weekly_programs supplied"}
                )
                continue

            for program in client.weekly_programs:
                for day in program.days:
                    if not day.meals:
                        continue
                    slots = [m.slot for m in day.meals]
                    fp = bucket_fingerprint(
                        calories=targets["calories"],
                        protein_g=targets["protein_g"],
                        restrictions=client.food_restrictions,
                        health_conditions=client.health_conditions,
                        slots=slots,
                    )
                    items.append(
                        WorkItem(
                            client_id=client.client_id,
                            week_start=program.week_start,
                            day=day.day,
                            fingerprint=fp,
                            day_targets=targets,
                            slots=slots,
                            meals=[m.model_dump() for m in day.meals],
                        )
                    )
        return items

    # -- step 4: one generate per bucket, with memo/repair/regenerate/fallback --

    def _recipes_for_bucket(
        self, fingerprint: str, item: WorkItem, restrictions: List[str]
    ) -> List[GeneratedRecipe]:
        memoized = self.memo_get(fingerprint)
        if memoized:
            return [GeneratedRecipe(**r) for r in memoized]

        splits = split_across_meal_slots(item.day_targets, item.slots)
        slot_specs = [SlotSpec(slot=s.slot, calories=s.calories, protein_g=s.protein_g, carbs_g=s.carbs_g, fat_g=s.fat_g) for s in splits]

        allowlist = self.allowlist_fn(restrictions)
        recipes = self._generate_and_repair(slot_specs, restrictions, allowlist)

        self.memo_put(
            fingerprint,
            [self._recipe_to_dict(r) for r in recipes],
            prompt_version=PROMPT_VERSION,
            allowlist_version=ALLOWLIST_VERSION,
            ttl_hours=BUCKET_MEMO_TTL_HOURS,
        )
        return recipes

    @staticmethod
    def _recipe_to_dict(r: GeneratedRecipe) -> Dict[str, Any]:
        return {
            "slot": r.slot,
            "name": r.name,
            "ingredients": r.ingredients,
            "instructions": r.instructions,
            "servings": r.servings,
            "macros_estimate": r.macros_estimate,
            "source": r.source,
        }

    def _generate_and_repair(
        self, slot_specs: List[SlotSpec], restrictions: List[str], allowlist: List[str]
    ) -> List[GeneratedRecipe]:
        attempts = 0
        recipes: List[GeneratedRecipe] = []
        while attempts <= MAX_REGENERATE_ATTEMPTS_PER_BUCKET:
            if self.llm_calls_used >= self.llm_calls_budget:
                logger.warning("LLM call budget exhausted (%d); using fallback recipes", self.llm_calls_budget)
                return [
                    GeneratedRecipe(**fallback_recipe(s.slot, {"calories": s.calories, "protein_g": s.protein_g, "carbs_g": s.carbs_g, "fat_g": s.fat_g}))
                    for s in slot_specs
                ]

            try:
                recipes = self.culin_fn(slots=slot_specs, restrictions=restrictions, allowlist=allowlist)
                self.llm_calls_used += 1
            except CulinGenerationError as exc:
                logger.warning("Culin generation failed (attempt %d): %s", attempts + 1, exc)
                attempts += 1
                continue

            recipes = self._score_and_repair_each(recipes, allowlist)
            if self._bucket_resolved_ok(recipes, allowlist):
                return recipes
            attempts += 1

        # Exhausted regenerate attempts: fall back per-slot for any recipe
        # that still doesn't resolve well enough, keep the ones that do.
        return self._apply_fallback_where_needed(recipes, slot_specs)

    def _score_and_repair_each(self, recipes: List[GeneratedRecipe], allowlist: List[str]) -> List[GeneratedRecipe]:
        repaired: List[GeneratedRecipe] = []
        for recipe in recipes:
            try:
                analysis = self.score_fn(recipe.ingredients, servings=recipe.servings)
            except Layer1Error as exc:
                logger.warning("Layer1 scoring failed for '%s': %s", recipe.name, exc)
                repaired.append(recipe)
                continue

            if not resolve_coverage_ok(analysis):
                new_ingredients, remaining = self.repair_fn(recipe.ingredients, analysis, allowlist)
                recipe.ingredients = new_ingredients
                if remaining == 0:
                    try:
                        analysis = self.score_fn(recipe.ingredients, servings=recipe.servings)
                    except Layer1Error:
                        pass

            recipe.macros_estimate = {
                "calories": analysis.calories,
                "protein_g": analysis.protein_g,
                "carbs_g": analysis.carbohydrates_g,
                "fat_g": analysis.fat_g,
                "resolve_coverage": analysis.resolve_coverage,
            }
            repaired.append(recipe)
        return repaired

    @staticmethod
    def _bucket_resolved_ok(recipes: List[GeneratedRecipe], allowlist: List[str]) -> bool:
        for r in recipes:
            coverage = (r.macros_estimate or {}).get("resolve_coverage")
            if coverage is not None and coverage < 1.0:
                # Allow partial coverage through if repair already ran once —
                # true zero-tolerance would regenerate forever on edge-case
                # ingredients. Anything below threshold at this point falls
                # back per-slot instead of blocking the whole bucket.
                from app.config import RESOLVE_COVERAGE_THRESHOLD

                if coverage < RESOLVE_COVERAGE_THRESHOLD:
                    return False
        return True

    def _apply_fallback_where_needed(self, recipes: List[GeneratedRecipe], slot_specs: List[SlotSpec]) -> List[GeneratedRecipe]:
        from app.config import RESOLVE_COVERAGE_THRESHOLD

        by_slot = {s.slot: s for s in slot_specs}
        out = []
        for r in recipes:
            coverage = (r.macros_estimate or {}).get("resolve_coverage", 1.0)
            if coverage is not None and coverage < RESOLVE_COVERAGE_THRESHOLD:
                spec = by_slot.get(r.slot)
                targets = {"calories": spec.calories, "protein_g": spec.protein_g, "carbs_g": spec.carbs_g, "fat_g": spec.fat_g} if spec else {}
                out.append(GeneratedRecipe(**fallback_recipe(r.slot, targets)))
            else:
                out.append(r)
        # Ensure every requested slot has a recipe even if Culin dropped one.
        covered_slots = {r.slot for r in out}
        for spec in slot_specs:
            if spec.slot not in covered_slots:
                out.append(GeneratedRecipe(**fallback_recipe(spec.slot, {"calories": spec.calories, "protein_g": spec.protein_g, "carbs_g": spec.carbs_g, "fat_g": spec.fat_g})))
        return out

    # -- step 5+6: fan out + assemble result tree --------------------------

    def run(self, request: Dict[str, Any]) -> JobOutcome:
        clients = [ClientRequest(**c) for c in request.get("clients", [])]
        items = self._build_work_items(clients)

        buckets: Dict[str, List[WorkItem]] = {}
        for item in items:
            buckets.setdefault(item.fingerprint, []).append(item)

        total_buckets = len(buckets)
        completed_buckets = 0
        client_results: Dict[str, Dict[str, Any]] = {}
        # Preserve restrictions per client_id for the (single) generate call.
        restrictions_by_client = {c.client_id: (c.food_restrictions + c.health_conditions) for c in clients}

        for fingerprint, members in buckets.items():
            restrictions = restrictions_by_client.get(members[0].client_id, [])
            try:
                recipes = self._recipes_for_bucket(fingerprint, members[0], restrictions)
            except (CulinGenerationError, Layer1Error) as exc:
                for m in members:
                    self.errors.append({"client_id": m.client_id, "day": m.day, "stage": "generation", "detail": str(exc)})
                completed_buckets += 1
                self._report_progress(len(clients), total_buckets, completed_buckets)
                continue

            recipes_by_slot = {r.slot: r for r in recipes}
            for member in members:
                self._fan_out_to_member(member, recipes_by_slot, client_results)

            completed_buckets += 1
            self._report_progress(len(clients), total_buckets, completed_buckets)

        completed_client_ids = set(client_results.keys())
        all_client_ids = {c.client_id for c in clients}
        failed_client_ids = all_client_ids - completed_client_ids

        if not client_results:
            status = "failed"
        elif failed_client_ids or self.errors:
            status = "partial"
        else:
            status = "completed"

        return JobOutcome(
            status=status,
            clients=list(client_results.values()),
            errors=self.errors,
            llm_calls_used=self.llm_calls_used,
        )

    def _fan_out_to_member(
        self, member: WorkItem, recipes_by_slot: Dict[str, GeneratedRecipe], client_results: Dict[str, Dict[str, Any]]
    ) -> None:
        client_entry = client_results.setdefault(
            member.client_id,
            {"client_id": member.client_id, "goals_policy_version": None, "days": []},
        )
        filled_meals = []
        for meal in member.meals:
            recipe = recipes_by_slot.get(meal["slot"])
            if recipe is None:
                self.errors.append(
                    {"client_id": member.client_id, "day": member.day, "meal_id": meal["meal_id"], "stage": "fanout", "detail": f"no recipe generated for slot '{meal['slot']}'"}
                )
                continue
            macros = recipe.macros_estimate or {}
            filled_meals.append(
                {
                    "meal_id": meal["meal_id"],
                    "slot": meal["slot"],
                    "recipe": {
                        "name": recipe.name,
                        "ingredients": recipe.ingredients,
                        "instructions": recipe.instructions,
                        "servings": recipe.servings,
                    },
                    "nutrition": macros,
                    "adherence": self._adherence(member, meal["slot"], macros),
                }
            )
        client_entry["goals_policy_version"] = member.day_targets.get("goals_policy_version")
        client_entry["days"].append(
            {
                "week_start": member.week_start,
                "day": member.day,
                "meals": filled_meals,
            }
        )

    @staticmethod
    def _adherence(member: WorkItem, slot: str, macros: Dict[str, Any]) -> Dict[str, Any]:
        splits = {s.slot: s for s in split_across_meal_slots(member.day_targets, member.slots)}
        target = splits.get(slot)
        if target is None or macros.get("calories") is None:
            return {}
        return {
            "target_calories": target.calories,
            "actual_calories": macros.get("calories"),
            "calories_delta": round((macros.get("calories") or 0) - target.calories, 1),
        }

    def _report_progress(self, total_clients: int, total_buckets: int, completed_buckets: int) -> None:
        self.progress_cb(
            {
                "total_clients": total_clients,
                "total_buckets": total_buckets,
                "completed_buckets": completed_buckets,
                "llm_calls_used": self.llm_calls_used,
                "llm_calls_budget": self.llm_calls_budget,
            }
        )


def run_plans_job(request: Dict[str, Any], *, llm_calls_budget: int, memo_get=None, memo_put=None, progress_cb=None) -> JobOutcome:
    runner = PlanRunner(llm_calls_budget=llm_calls_budget, memo_get=memo_get, memo_put=memo_put, progress_cb=progress_cb)
    return runner.run(request)
