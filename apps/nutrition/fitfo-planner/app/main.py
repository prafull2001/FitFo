"""FastAPI entry point for fitfo-planner.

Two public contracts: POST /fitfo/v1/goals (sync) and POST /fitfo/v1/plans
(async job). See README.md for the deployment runbook.
"""

import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app import db
from app.config import CORS_ORIGINS, RUN_WORKER_INPROCESS, required_env_errors
from app.routes.goals import router as goals_router
from app.routes.plans import router as plans_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    datefmt="%Y-%m-%dT%H:%M:%S%z",
)
logger = logging.getLogger(__name__)

app = FastAPI(title="fitfo-planner", version="1.0.0")

origins = [o.strip() for o in CORS_ORIGINS.split(",") if o.strip()]
if origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["*"],
    )

app.include_router(goals_router)
app.include_router(plans_router)


@app.on_event("startup")
def on_startup() -> None:
    app.state.ready = False
    errors = required_env_errors()
    for err in errors:
        logger.warning("config check: %s", err)

    try:
        db.migrate()
        app.state.ready = True
    except Exception:
        logger.exception("schema migration failed at startup")
        app.state.ready = False
        return

    if RUN_WORKER_INPROCESS:
        from app.worker import start_in_process_thread

        start_in_process_thread()
        logger.info("in-process worker thread started (RUN_WORKER_INPROCESS=true)")
    else:
        logger.info("in-process worker disabled; run `python -m app.worker` as a separate process/command")


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(status_code=500, content={"detail": "Something went wrong. Please try again."})


@app.middleware("http")
async def log_requests(request: Request, call_next):
    request_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
    request.state.request_id = request_id
    start = time.perf_counter()
    response = await call_next(request)
    duration_ms = (time.perf_counter() - start) * 1000
    response.headers["X-Request-ID"] = request_id
    logger.info("request_id=%s %s %s %s %.2fms", request_id, request.method, request.url.path, response.status_code, duration_ms)
    return response


@app.get("/health")
def health():
    """Liveness only — does not touch the DB."""
    return {"status": "ok"}


@app.get("/ready")
def ready(request: Request):
    """Readiness: schema migration completed and DB is reachable."""
    if getattr(request.app.state, "ready", False):
        return {"status": "ready"}
    return JSONResponse(status_code=503, content={"status": "starting"})


@app.get("/")
def root():
    return {
        "service": "fitfo-planner",
        "version": "1.0.0",
        "endpoints": {
            "POST /fitfo/v1/goals": "Sync, deterministic daily macro targets.",
            "POST /fitfo/v1/plans": "Async job: fills FitFo's week/day/meal skeleton with recipes.",
            "GET /fitfo/v1/plans/jobs/{job_id}": "Job status + progress.",
            "GET /fitfo/v1/plans/jobs/{job_id}/result": "Filled plan tree + partial errors.",
            "GET /health": "Liveness.",
            "GET /ready": "Readiness (schema migrated).",
            "GET /docs": "Interactive API docs.",
        },
    }
