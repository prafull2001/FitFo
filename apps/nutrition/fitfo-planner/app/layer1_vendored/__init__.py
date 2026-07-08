"""Vendored subset of Culin's Layer1 ingredient parser + nutrient calculator.

Ported from `nutrition_engine/layers/layer1/layer1_app/services/{parser,calculator}.py`
so fitfo-planner can resolve/score ingredients in-process against Layer1's
ingredient DB (LAYER1_DATABASE_URL) without depending on an HTTP endpoint
that Culin's deployed nutrition-engine service doesn't currently expose.

Deliberately trimmed to only what fitfo-planner actually calls:
  - DB-session ingredient matching (no in-memory lookup-table mode)
  - No cooking-method retention factors (fitfo-planner never sets one)
  - No audit trail / validator (not consumed by app/allowlist.py)

This package only ever issues read (SELECT) queries — see app/layer1_vendored/db.py.
"""
