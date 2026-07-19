"""Program Agent V2 Step 9 — thin InitialWeekPlannerModelClient adapter.

Reuses the repository OpenAI chat URL, retry backoff helpers, and env-based
credential/model configuration used by ``llm_json`` / other AI services.

Uses OpenAI strict ``json_schema`` structured outputs (not ``json_object``).
Never logs snapshots, credentials, or provider response bodies into returned
issues. Synchronous only — callers must not run this on the FastAPI event loop
without a thread-pool dispatch (the admin route is a sync ``def``).
"""

from __future__ import annotations

import json
import logging
import os
import time
from typing import Any, Mapping, Sequence

import httpx

from app.services.llm_json import OPENAI_CHAT_URL
from app.services.openai_http_errors import (
    response_indicates_insufficient_quota,
    user_message_for_openai_chat_error,
)
from app.services.openai_retry import (
    DEFAULT_BASE_BACKOFF_SECONDS,
    DEFAULT_MAX_ATTEMPTS,
    DEFAULT_MAX_BACKOFF_SECONDS,
    RETRYABLE_STATUSES,
    compute_backoff_delay,
)
from app.services.program_agent_v2_planner import (
    ProgramAgentV2ModelUnavailableError,
    ProgramAgentV2PlannerTransportError,
)

_LOG = logging.getLogger(__name__)

# Settings keys (same env-backed configuration style as other AI services).
_PREVIEW_MODEL_ENV = "PROGRAM_AGENT_V2_PREVIEW_MODEL"
_OPENAI_KEY_ENV = "OPENAI_API_KEY"
_TIMEOUT_ENV = "PROGRAM_AGENT_V2_PREVIEW_TIMEOUT_SECONDS"
_DEFAULT_TIMEOUT_SECONDS = 90.0


def preview_model_id_from_settings() -> str | None:
    model = (os.environ.get(_PREVIEW_MODEL_ENV) or "").strip()
    return model or None


def openai_api_key_from_settings() -> str | None:
    key = (os.environ.get(_OPENAI_KEY_ENV) or "").strip()
    return key or None


def preview_timeout_seconds_from_settings() -> float:
    raw = (os.environ.get(_TIMEOUT_ENV) or "").strip()
    if not raw:
        return _DEFAULT_TIMEOUT_SECONDS
    try:
        value = float(raw)
    except ValueError as exc:
        raise ProgramAgentV2ModelUnavailableError(
            f"{_TIMEOUT_ENV} must be a positive number"
        ) from exc
    if value <= 0:
        raise ProgramAgentV2ModelUnavailableError(
            f"{_TIMEOUT_ENV} must be a positive number"
        )
    return value


def preview_model_configured() -> bool:
    return bool(preview_model_id_from_settings() and openai_api_key_from_settings())


def resolve_preview_model_id() -> str:
    model = preview_model_id_from_settings()
    if not model:
        raise ProgramAgentV2ModelUnavailableError(
            f"{_PREVIEW_MODEL_ENV} is not configured"
        )
    return model


def _api_key() -> str:
    key = openai_api_key_from_settings()
    if not key:
        raise ProgramAgentV2ModelUnavailableError(f"{_OPENAI_KEY_ENV} is not set")
    return key


def _loads_json_content(raw: str) -> Mapping[str, Any]:
    text = (raw or "").strip()
    if not text:
        raise ProgramAgentV2PlannerTransportError(
            "planner model returned empty content",
            issues=("empty_model_content",),
        )
    try:
        payload = json.loads(text)
    except json.JSONDecodeError as exc:
        raise ProgramAgentV2PlannerTransportError(
            "planner model returned non-JSON content",
            issues=("non_json_model_content",),
        ) from exc
    if not isinstance(payload, Mapping):
        raise ProgramAgentV2PlannerTransportError(
            "planner model returned a non-mapping JSON payload",
            issues=("non_mapping_model_content",),
        )
    return dict(payload)


def _normalize_schema_for_openai_strict(node: Any) -> Any:
    """Make a Pydantic/JSON schema compatible with OpenAI strict structured outputs.

    OpenAI requires every object ``properties`` key to appear in ``required``,
    and ``additionalProperties: false`` on every object. Optional fields must
    stay present as nullable (``anyOf`` / ``type: null``), which Pydantic
    already emits for ``X | None``.
    """
    if isinstance(node, list):
        return [_normalize_schema_for_openai_strict(item) for item in node]
    if not isinstance(node, Mapping):
        return node

    out: dict[str, Any] = {}
    for key, value in node.items():
        # Defaults are not part of the OpenAI strict contract and can confuse
        # optional-vs-required checks when Pydantic omits fields from required.
        if key == "default":
            continue
        out[key] = _normalize_schema_for_openai_strict(value)

    if out.get("type") == "object" or "properties" in out:
        props = out.get("properties")
        if isinstance(props, Mapping) and props:
            out["properties"] = {
                name: _normalize_schema_for_openai_strict(prop)
                for name, prop in props.items()
            }
            out["required"] = list(props.keys())
            out["additionalProperties"] = False

    defs = out.get("$defs")
    if isinstance(defs, Mapping):
        out["$defs"] = {
            name: _normalize_schema_for_openai_strict(defn)
            for name, defn in defs.items()
        }

    defs_alt = out.get("definitions")
    if isinstance(defs_alt, Mapping):
        out["definitions"] = {
            name: _normalize_schema_for_openai_strict(defn)
            for name, defn in defs_alt.items()
        }

    return out


def _strict_json_schema_response_format(output_schema: Mapping[str, Any]) -> dict[str, Any]:
    """Build OpenAI strict structured-output response_format."""
    schema = _normalize_schema_for_openai_strict(dict(output_schema))
    # OpenAI strict mode expects a root object schema.
    if schema.get("type") != "object":
        schema = {
            "type": "object",
            "additionalProperties": False,
            "properties": {"value": schema},
            "required": ["value"],
        }
    return {
        "type": "json_schema",
        "json_schema": {
            "name": "program_agent_v2_initial_week_planning_decision",
            "strict": True,
            "schema": schema,
        },
    }


def _post_with_retries_sync(
    *,
    url: str,
    headers: Mapping[str, str],
    payload: Mapping[str, Any],
    timeout: httpx.Timeout,
    log_label: str,
    max_attempts: int = DEFAULT_MAX_ATTEMPTS,
) -> httpx.Response:
    """Sync retry loop mirroring ``openai_retry.post_with_retries`` semantics."""
    last_request_error: httpx.RequestError | None = None
    with httpx.Client(timeout=timeout) as client:
        for attempt in range(1, max_attempts + 1):
            try:
                resp = client.post(url, headers=dict(headers), json=dict(payload))
            except httpx.RequestError as exc:
                last_request_error = exc
                if attempt >= max_attempts:
                    raise
                delay = compute_backoff_delay(
                    attempt,
                    None,
                    base=DEFAULT_BASE_BACKOFF_SECONDS,
                    cap=DEFAULT_MAX_BACKOFF_SECONDS,
                )
                _LOG.warning(
                    "openai_retry label=%s network_error=%s retry_in=%.2fs attempt=%s/%s",
                    log_label,
                    type(exc).__name__,
                    delay,
                    attempt,
                    max_attempts,
                )
                time.sleep(delay)
                continue

            if resp.status_code not in RETRYABLE_STATUSES or attempt >= max_attempts:
                return resp

            if resp.status_code == 429 and response_indicates_insufficient_quota(
                resp.text
            ):
                _LOG.error(
                    "openai_retry label=%s status=429 insufficient_quota — not retrying",
                    log_label,
                )
                return resp

            delay = compute_backoff_delay(
                attempt,
                resp,
                base=DEFAULT_BASE_BACKOFF_SECONDS,
                cap=DEFAULT_MAX_BACKOFF_SECONDS,
            )
            _LOG.warning(
                "openai_retry label=%s status=%s retry_in=%.2fs attempt=%s/%s",
                log_label,
                resp.status_code,
                delay,
                attempt,
                max_attempts,
            )
            time.sleep(delay)

    if last_request_error is not None:
        raise last_request_error
    raise RuntimeError("post_with_retries_sync exhausted attempts without a response")


class ProgramAgentV2PreviewModelClient:
    """OpenAI-backed structured client for Step 6 planning."""

    def __init__(
        self,
        *,
        model: str | None = None,
        timeout_seconds: float | None = None,
        chat_url: str | None = None,
    ) -> None:
        self._model = (model or "").strip() or None
        self._timeout_seconds = (
            timeout_seconds
            if timeout_seconds is not None
            else preview_timeout_seconds_from_settings()
        )
        self._chat_url = (chat_url or OPENAI_CHAT_URL).strip()

    def generate_structured(
        self,
        *,
        system_prompt: str,
        input_payload: Mapping[str, Any],
        output_schema: Mapping[str, Any],
        repair_issues: Sequence[str] | None = None,
    ) -> Mapping[str, Any]:
        model = self._model or resolve_preview_model_id()
        key = _api_key()

        user_parts = [
            "Produce a valid planning decision JSON object.",
            "Planner input follows.",
            json.dumps(dict(input_payload), separators=(",", ":")),
        ]
        if repair_issues:
            user_parts.append("Repair the previous response. Issues:")
            user_parts.append(json.dumps(list(repair_issues), separators=(",", ":")))

        headers = {
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": "\n\n".join(user_parts)},
            ],
            "temperature": 0,
            "response_format": _strict_json_schema_response_format(output_schema),
        }
        # Never log snapshot/secrets/prompt bodies — model id only.
        _LOG.info(
            "ai_provider=OpenAI task=program_agent_v2_preview model=%s repair=%s",
            model,
            bool(repair_issues),
        )
        timeout = httpx.Timeout(self._timeout_seconds, connect=15.0)

        try:
            resp = _post_with_retries_sync(
                url=self._chat_url,
                headers=headers,
                payload=payload,
                timeout=timeout,
                log_label=f"task=program_agent_v2_preview model={model}",
            )
        except httpx.TimeoutException as exc:
            _LOG.warning(
                "program_agent_v2_preview model timeout model=%s",
                model,
            )
            raise ProgramAgentV2PlannerTransportError(
                "planner model request timed out",
                issues=("planner_timeout",),
            ) from exc
        except httpx.RequestError as exc:
            _LOG.warning(
                "program_agent_v2_preview transport error model=%s err=%s",
                model,
                type(exc).__name__,
            )
            raise ProgramAgentV2PlannerTransportError(
                "planner model transport failed",
                issues=("planner_transport_failed",),
            ) from exc
        except ProgramAgentV2PlannerTransportError:
            raise
        except Exception as exc:  # noqa: BLE001
            _LOG.exception("program_agent_v2_preview unexpected transport failure")
            raise ProgramAgentV2PlannerTransportError(
                "planner model transport failed",
                issues=("planner_transport_failed",),
            ) from exc

        if resp.status_code != 200:
            # Log status only — never put provider body into returned issues.
            _LOG.warning(
                "program_agent_v2_preview provider_http status=%s model=%s",
                resp.status_code,
                model,
            )
            _ = user_message_for_openai_chat_error(resp.status_code, resp.text)
            raise ProgramAgentV2PlannerTransportError(
                "planner model HTTP error",
                issues=(f"planner_http_{resp.status_code}",),
            )

        try:
            body = resp.json()
        except Exception as exc:  # noqa: BLE001
            raise ProgramAgentV2PlannerTransportError(
                "planner model returned non-JSON HTTP body",
                issues=("non_json_http_body",),
            ) from exc

        if not isinstance(body, Mapping):
            raise ProgramAgentV2PlannerTransportError(
                "planner model returned a non-mapping HTTP body",
                issues=("non_mapping_http_body",),
            )

        choices = body.get("choices") or []
        if not choices:
            raise ProgramAgentV2PlannerTransportError(
                "planner model returned no choices",
                issues=("empty_choices",),
            )
        content = ((choices[0].get("message") or {}).get("content") or "").strip()
        return _loads_json_content(content)


def get_preview_model_client() -> ProgramAgentV2PreviewModelClient:
    """Factory used by the admin route. Raises typed unavailable when unconfigured."""
    if not preview_model_configured():
        raise ProgramAgentV2ModelUnavailableError(
            "PROGRAM_AGENT_V2_PREVIEW_MODEL or OPENAI_API_KEY is not configured"
        )
    return ProgramAgentV2PreviewModelClient(
        model=resolve_preview_model_id(),
        timeout_seconds=preview_timeout_seconds_from_settings(),
    )


__all__ = [
    "ProgramAgentV2PreviewModelClient",
    "get_preview_model_client",
    "openai_api_key_from_settings",
    "preview_model_configured",
    "preview_model_id_from_settings",
    "preview_timeout_seconds_from_settings",
    "resolve_preview_model_id",
]
