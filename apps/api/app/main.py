import os
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv

# Load .env before importing app code that reads os.environ.
_BACKEND_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(_BACKEND_ROOT / ".env", override=True)

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.routers import (
    admin_audience,
    admin_board,
    admin_business,
    admin_challenges,
    admin_codes,
    admin_campaigns,
    admin_lead_drip,
    admin_marketing,
    marketing_public,
    lead_drip_public,
    admin_costs,
    admin_corpus,
    admin_discord,
    discord_interactions,
    admin_library,
    admin_notifications,
    admin_payouts,
    admin_pipeline,
    admin_posthog,
    admin_power_users,
    admin_program_agent_v2,
    admin_referrals,
    admin_sms,
    admin_vc_outreach,
    coaching_admin,
    coaching_billing,
    coaching_chat,
    coaching_client,
    coaching_client_chat,
    coaching_coach,
    coaching_connect,
    coaching_migrations,
    coaching_live,
    coaching_private_calls,
    coaching_program_agent_v2,
    coaching_program_agent_v2_memory,
    coaching_public,
    coaching_referral,
    coaching_scheduled_calls,
    coaching_swim,
    coaching_voice,
    community_programming,
    creator_brain_import,
    admin_user_recovery,
    admin_user_streak,
    admin_user_subscription,
    admin_users,
    app_config,
    auth,
    billing,
    body_progress,
    body_weight,
    cardio_logs,
    chat,
    completed_workouts,
    creator_workouts,
    csv_imports,
    document_workouts,
    exercises,
    challenges,
    community,
    direct_messages,
    feedback,
    friends,
    friend_challenges,
    health,
    ingest,
    instagram,
    jobs,
    leaderboard,
    lift_history,
    notification_events,
    referrals,
    revenuecat,
    resend_webhooks,
    saved_workouts,
    scheduled_workouts,
    sendblue_webhooks,
    status_public,
    telnyx_webhooks,
    user_custom_exercises,
    voice_workouts,
    webhooks,
    webinar_followup,
    whoop,
    whop_webhooks,
    workout_groups,
    workout_posts,
)
import threading

from app.services import notification_scheduler, system_health_metrics, user_app_activity
from app.services.schema_migrations import ensure_pending_schema


_DEFAULT_WEB_ALLOWED_ORIGINS = [
    "https://www.fitfo.app",
    "https://fitfo.app",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    # Next falls back to 3001 whenever 3000 is already taken locally.
    "http://localhost:3001",
    "http://127.0.0.1:3001",
    "http://localhost:8081",
    "http://127.0.0.1:8081",
    "http://localhost:19006",
    "http://127.0.0.1:19006",
]


def _split_env_list(raw: str) -> list[str]:
    values: list[str] = []
    for chunk in raw.replace("\n", ",").replace(";", ",").split(","):
        value = chunk.strip().rstrip("/")
        if value:
            values.append(value)
    return values


def _web_allowed_origins() -> list[str]:
    env_origins = _split_env_list(os.environ.get("WEB_ALLOWED_ORIGINS") or "")
    return list(dict.fromkeys([*_DEFAULT_WEB_ALLOWED_ORIGINS, *env_origins]))


def _scheduler_enabled() -> bool:
    raw = (os.environ.get("DISABLE_NOTIFICATION_SCHEDULER") or "").strip().lower()
    return raw not in ("1", "true", "yes")


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_pending_schema()
    # Trial / conversion push notifications run in-process via APScheduler.
    # Only one replica should run the scheduler — set DISABLE_NOTIFICATION_SCHEDULER=1
    # on all other instances behind HAProxy.
    if _scheduler_enabled():
        notification_scheduler.start_scheduler()
    try:
        yield
    finally:
        if _scheduler_enabled():
            notification_scheduler.shutdown_scheduler()


app = FastAPI(title="LiftSync API", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_web_allowed_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def collect_system_health_metrics(request, call_next):
    status_code = 500
    try:
        response = await call_next(request)
        status_code = response.status_code
        return response
    finally:
        system_health_metrics.observe_api_response(
            path=request.url.path,
            method=request.method,
            status_code=status_code,
        )
        # Best-effort: record latest native app version for authenticated traffic.
        # Copy headers first — Request is not safe after the response returns.
        try:
            headers = request.headers
            app_version = headers.get(user_app_activity.HEADER_APP_VERSION)
            if app_version:
                platform = headers.get(user_app_activity.HEADER_APP_PLATFORM)
                authorization = headers.get("authorization") or headers.get(
                    "Authorization"
                )
                threading.Thread(
                    target=user_app_activity.maybe_record_from_headers,
                    kwargs={
                        "app_version": app_version,
                        "platform": platform,
                        "authorization": authorization,
                    },
                    daemon=True,
                ).start()
        except Exception:
            pass

app.include_router(health.router)
app.include_router(app_config.router)
app.include_router(auth.router)
app.include_router(billing.router)
app.include_router(notification_events.router)
app.include_router(exercises.router)
app.include_router(ingest.router)
app.include_router(instagram.router)
app.include_router(jobs.router)
app.include_router(saved_workouts.router)
app.include_router(voice_workouts.router)
app.include_router(document_workouts.router)
app.include_router(csv_imports.router)
app.include_router(feedback.router)
app.include_router(status_public.router)
app.include_router(completed_workouts.router)
app.include_router(workout_posts.router)
app.include_router(coaching_public.router)
app.include_router(lead_drip_public.router)
# Public tracking endpoints (/m/o, /m/c, /m/u) — unauthenticated by design;
# these URLs live inside sent emails and are opened by recipients' mail clients.
app.include_router(marketing_public.router)
app.include_router(coaching_billing.router)
app.include_router(coaching_connect.router)
app.include_router(coaching_referral.router)
app.include_router(coaching_coach.router)
app.include_router(coaching_migrations.router)
app.include_router(coaching_chat.router)
app.include_router(coaching_voice.router)
app.include_router(creator_brain_import.router)
app.include_router(coaching_admin.router)
app.include_router(coaching_client.router)
app.include_router(coaching_swim.router)
app.include_router(coaching_client_chat.router)
app.include_router(coaching_live.router)
app.include_router(coaching_private_calls.router)
app.include_router(coaching_scheduled_calls.router)
app.include_router(coaching_program_agent_v2.router)
app.include_router(coaching_program_agent_v2.client_router)
app.include_router(coaching_program_agent_v2_memory.router)
app.include_router(community_programming.router)
app.include_router(creator_workouts.router)
app.include_router(lift_history.router)
app.include_router(leaderboard.router)
app.include_router(friends.router)
app.include_router(friend_challenges.router)
app.include_router(workout_groups.router)
app.include_router(challenges.router)
app.include_router(community.router)
app.include_router(direct_messages.router)
app.include_router(referrals.router)
app.include_router(body_weight.router)
app.include_router(cardio_logs.router)
app.include_router(body_progress.router)
app.include_router(user_custom_exercises.router)
app.include_router(scheduled_workouts.router)
app.include_router(admin_corpus.router)
app.include_router(admin_discord.router)
app.include_router(discord_interactions.router)
app.include_router(admin_pipeline.router)
app.include_router(admin_library.router)
app.include_router(admin_user_recovery.router)
app.include_router(admin_user_streak.router)
app.include_router(admin_user_subscription.router)
app.include_router(admin_users.router)
app.include_router(admin_program_agent_v2.router)
app.include_router(admin_audience.router)
app.include_router(admin_posthog.router)
app.include_router(admin_power_users.router)
app.include_router(admin_codes.router)
app.include_router(admin_challenges.router)
app.include_router(admin_business.router)
app.include_router(admin_board.router)
app.include_router(admin_referrals.router)
app.include_router(admin_costs.router)
app.include_router(admin_notifications.router)
app.include_router(admin_sms.router)
app.include_router(admin_campaigns.router)
app.include_router(admin_marketing.router)
app.include_router(admin_payouts.router)
app.include_router(admin_lead_drip.router)
app.include_router(admin_vc_outreach.router)
app.include_router(chat.router)
app.include_router(webhooks.router)
app.include_router(resend_webhooks.router)
app.include_router(sendblue_webhooks.router)
app.include_router(telnyx_webhooks.router)
app.include_router(revenuecat.router)
app.include_router(whoop.router)
app.include_router(webinar_followup.router)
# Whop webhook receiver, exposed at both /webhooks/whop (existing convention)
# and /api/v1/webhooks/whop (path requested for the Whop dashboard).
app.include_router(whop_webhooks.router)
app.include_router(whop_webhooks.router, prefix="/api/v1")
