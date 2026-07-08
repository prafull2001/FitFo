"""fitfo-planner: standalone meal-planning microservice for FitFo.

Ships as a single image FitFo runs in their own VPC. Two contracts:
  POST /fitfo/v1/goals  - sync, deterministic daily macro targets
  POST /fitfo/v1/plans  - async job that fills FitFo's week/day/meal skeleton
                          with Culin-generated, Layer1-scored recipes.

See README.md for the full deployment runbook and environment variables.
"""
