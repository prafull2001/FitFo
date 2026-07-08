"""POST /fitfo/v1/goals - sync, deterministic, no LLM."""

import logging

from fastapi import APIRouter, Depends

from app.auth import require_api_key
from app.config import GOALS_POLICY_VERSION
from app.goals import default_slots_for_count, estimate_nutrition_targets, suggested_split, targets_to_dict
from app.schemas import ClientGoals, GoalsRequest, GoalsResponse

logger = logging.getLogger(__name__)
router = APIRouter()


@router.post("/fitfo/v1/goals", response_model=GoalsResponse)
def compute_goals(req: GoalsRequest, _identity: str = Depends(require_api_key)) -> GoalsResponse:
    out = []
    for client in req.clients:
        try:
            if client.body is None:
                out.append(
                    ClientGoals(
                        client_id=client.client_id,
                        calories=0, protein_g=0, carbs_g=0, fat_g=0, water_oz=0,
                        bmr=0, maintenance_calories=0, activity_multiplier=0,
                        goals_policy_version=GOALS_POLICY_VERSION,
                        error="'body' is required on /goals (targets-only clients don't need this endpoint)",
                    )
                )
                continue

            targets = estimate_nutrition_targets(client.body)
            payload = targets_to_dict(targets)
            split = None
            if client.meals_per_day:
                slots = default_slots_for_count(client.meals_per_day)
                split = suggested_split(targets, slots)

            out.append(
                ClientGoals(
                    client_id=client.client_id,
                    calories=payload["calories"],
                    protein_g=payload["protein_g"],
                    carbs_g=payload["carbs_g"],
                    fat_g=payload["fat_g"],
                    water_oz=payload["water_oz"],
                    bmr=payload["bmr"],
                    maintenance_calories=payload["maintenance_calories"],
                    activity_multiplier=payload["activity_multiplier"],
                    goals_policy_version=GOALS_POLICY_VERSION,
                    suggested_split=split,
                )
            )
        except Exception as exc:
            logger.exception("goals computation failed for client %s", client.client_id)
            out.append(
                ClientGoals(
                    client_id=client.client_id,
                    calories=0, protein_g=0, carbs_g=0, fat_g=0, water_oz=0,
                    bmr=0, maintenance_calories=0, activity_multiplier=0,
                    goals_policy_version=GOALS_POLICY_VERSION,
                    error=str(exc),
                )
            )

    return GoalsResponse(goals_policy_version=GOALS_POLICY_VERSION, clients=out)
