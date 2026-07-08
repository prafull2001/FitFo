"""Test environment. Sets required env vars before any `app.*` module is
imported, since app/config.py reads os.environ once at import time.
"""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost:5432/test")
os.environ.setdefault("FITFO_PLANNER_API_KEYS", "test-api-key")
os.environ.setdefault("CULIN_BACKEND_BASE_URL", "http://culin.test")
os.environ.setdefault("CULIN_INTERNAL_API_KEY", "test-internal-key")
os.environ.setdefault("LAYER1_DATABASE_URL", "postgresql://test:test@localhost:5432/layer1_test")
os.environ.setdefault("GOALS_POLICY_VERSION", "1.0.0-test")
os.environ.setdefault("PROMPT_VERSION", "1.0.0-test")
os.environ.setdefault("ALLOWLIST_VERSION", "1.0.0-test")
os.environ.setdefault("MAX_LLM_CALLS_PER_JOB", "5")
os.environ.setdefault("RATE_LIMIT_RPM", "0")  # disabled in tests
