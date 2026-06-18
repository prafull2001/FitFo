# App Update Campaign Push Notification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Send a one-shot push notification to all users with registered push tokens announcing new app features, triggered on demand via an admin API endpoint.

**Architecture:** A new campaign service (`app_update_campaign.py`) follows the exact pattern of `winback_campaign.py` — idempotent via `notification_log` (user_id + kind), admin-triggered via `POST /admin/notifications/app-update` with dry_run support. Targets all push-token holders since app version is not stored per-user; the copy ("new features, check them out") is appropriate for all users regardless of app version.

**Tech Stack:** Python 3.11, FastAPI, Supabase Python SDK, Expo Push API (`expo_push.send_push`), `unittest` + `unittest.mock.patch`

---

## File Map

| Action | Path | Responsibility |
|--------|------|----------------|
| Create | `apps/api/app/services/app_update_campaign.py` | Campaign logic: copy, idempotent send loop, result dataclass |
| Modify | `apps/api/app/routers/admin_notifications.py` | Add `POST /admin/notifications/app-update` endpoint |
| Create | `apps/api/tests/test_app_update_campaign.py` | Unit tests (all external calls mocked) |

---

## Task 1: Campaign service

**Files:**
- Create: `apps/api/app/services/app_update_campaign.py`

- [ ] **Step 1: Write the failing test first**

  Create `apps/api/tests/test_app_update_campaign.py`:

  ```python
  """Tests for the app update announcement push campaign."""

  from __future__ import annotations

  import unittest
  from typing import Any, Dict, List, Optional, Tuple
  from unittest.mock import patch

  from app.services import app_update_campaign


  class _Recorder:
      def __init__(self) -> None:
          self.tokens_by_user: Dict[str, List[str]] = {}
          self.has_log: Dict[Tuple[str, str, Optional[str]], bool] = {}
          self.log_inserts: List[Dict[str, Any]] = []
          self.push_sends: List[Dict[str, Any]] = []

      def list_tokens(self, user_id: str) -> List[str]:
          return list(self.tokens_by_user.get(user_id, []))

      def has_log_fn(
          self, *, user_id: str, kind: str, subscription_state_id: Optional[str]
      ) -> bool:
          return self.has_log.get((user_id, kind, subscription_state_id), False)

      def insert_log_fn(
          self,
          *,
          user_id: str,
          kind: str,
          subscription_state_id: Optional[str],
          sent_payload: Any,
          expo_response: Any,
      ) -> Dict[str, Any]:
          entry = {
              "user_id": user_id,
              "kind": kind,
              "subscription_state_id": subscription_state_id,
              "sent_payload": dict(sent_payload),
              "expo_response": expo_response,
          }
          self.log_inserts.append(entry)
          self.has_log[(user_id, kind, subscription_state_id)] = True
          return entry

      def send_push_fn(
          self,
          *,
          expo_push_tokens: List[str],
          title: str,
          body: str,
          data: Any = None,
          log_label: str = "push",
      ) -> Dict[str, Any]:
          self.push_sends.append(
              {
                  "tokens": list(expo_push_tokens),
                  "title": title,
                  "body": body,
                  "data": dict(data or {}),
                  "label": log_label,
              }
          )
          return {"data": [{"status": "ok"}]}


  class AppUpdateCampaignTests(unittest.TestCase):
      def setUp(self) -> None:
          self.recorder = _Recorder()
          self._patches = [
              patch.object(
                  app_update_campaign.subscription_state,
                  "has_notification_log",
                  self.recorder.has_log_fn,
              ),
              patch.object(
                  app_update_campaign.subscription_state,
                  "insert_notification_log",
                  self.recorder.insert_log_fn,
              ),
              patch.object(
                  app_update_campaign,
                  "list_expo_push_tokens_for_user",
                  self.recorder.list_tokens,
              ),
              patch.object(
                  app_update_campaign.expo_push,
                  "send_push",
                  self.recorder.send_push_fn,
              ),
          ]
          for p in self._patches:
              p.start()

      def tearDown(self) -> None:
          for p in self._patches:
              p.stop()

      def test_sends_to_all_push_token_users(self) -> None:
          self.recorder.tokens_by_user["user-1"] = ["ExponentPushToken[abc]"]
          self.recorder.tokens_by_user["user-2"] = ["ExponentPushToken[def]"]
          with patch.object(
              app_update_campaign,
              "list_user_ids_with_push_tokens",
              return_value=["user-1", "user-2"],
          ):
              result = app_update_campaign.send_app_update_notifications()

          self.assertEqual(result.candidates, 2)
          self.assertEqual(result.sent, 2)
          self.assertEqual(len(self.recorder.push_sends), 2)
          msg = self.recorder.push_sends[0]
          self.assertIn("FitFo", msg["title"])
          self.assertIn("features", msg["body"])
          self.assertEqual(msg["data"]["kind"], app_update_campaign.APP_UPDATE_KIND)
          self.assertEqual(msg["data"]["deepLink"], app_update_campaign.DEEP_LINK_WORKOUTS)

      def test_idempotent_second_run(self) -> None:
          self.recorder.tokens_by_user["user-1"] = ["ExponentPushToken[abc]"]
          with patch.object(
              app_update_campaign,
              "list_user_ids_with_push_tokens",
              return_value=["user-1"],
          ):
              app_update_campaign.send_app_update_notifications()
              result = app_update_campaign.send_app_update_notifications()

          self.assertEqual(result.sent, 0)
          self.assertEqual(result.skipped_already_sent, 1)
          self.assertEqual(len(self.recorder.push_sends), 1)

      def test_dry_run_does_not_send_or_log(self) -> None:
          self.recorder.tokens_by_user["user-1"] = ["ExponentPushToken[abc]"]
          with patch.object(
              app_update_campaign,
              "list_user_ids_with_push_tokens",
              return_value=["user-1"],
          ):
              result = app_update_campaign.send_app_update_notifications(dry_run=True)

          self.assertEqual(result.sent, 1)
          self.assertTrue(result.dry_run)
          self.assertEqual(len(self.recorder.push_sends), 0)
          self.assertEqual(len(self.recorder.log_inserts), 0)

      def test_skips_users_with_no_tokens(self) -> None:
          # user-1 has no tokens; user-2 has tokens
          self.recorder.tokens_by_user["user-2"] = ["ExponentPushToken[abc]"]
          with patch.object(
              app_update_campaign,
              "list_user_ids_with_push_tokens",
              return_value=["user-1", "user-2"],
          ):
              result = app_update_campaign.send_app_update_notifications()

          self.assertEqual(result.candidates, 2)
          self.assertEqual(result.sent, 1)
          self.assertEqual(result.skipped_no_tokens, 1)
          self.assertEqual(len(self.recorder.push_sends), 1)

      def test_empty_user_list_returns_zero(self) -> None:
          with patch.object(
              app_update_campaign,
              "list_user_ids_with_push_tokens",
              return_value=[],
          ):
              result = app_update_campaign.send_app_update_notifications()

          self.assertEqual(result.candidates, 0)
          self.assertEqual(result.sent, 0)
          self.assertEqual(len(self.recorder.push_sends), 0)

      def test_limit_passed_through(self) -> None:
          with patch.object(
              app_update_campaign,
              "list_user_ids_with_push_tokens",
              return_value=[],
          ) as mock_fn:
              app_update_campaign.send_app_update_notifications(limit=100)

          mock_fn.assert_called_once_with(limit=100)


  if __name__ == "__main__":
      unittest.main()
  ```

- [ ] **Step 2: Run the test — expect ImportError**

  ```bash
  cd apps/api && PYTHONPATH=. .venv/bin/pytest tests/test_app_update_campaign.py -v 2>&1 | head -15
  ```
  Expected: `ModuleNotFoundError: No module named 'app.services.app_update_campaign'`

- [ ] **Step 3: Create `apps/api/app/services/app_update_campaign.py`**

  ```python
  """One-shot app update announcement push campaign.

  Targets all users with registered Expo push tokens. Idempotent via
  notification_log (user_id, kind, subscription_state_id=NULL) so re-running
  the admin endpoint never double-sends.

  Trigger via POST /admin/notifications/app-update (dry_run=true to preview).
  """
  from __future__ import annotations

  import logging
  from dataclasses import dataclass
  from typing import Any, Dict, Mapping, Optional

  from app.services import expo_push, subscription_state
  from app.services.supabase_db import (
      list_expo_push_tokens_for_user,
      list_user_ids_with_push_tokens,
  )

  _LOG = logging.getLogger(__name__)

  DEEP_LINK_WORKOUTS = "fitfo://workouts"
  APP_UPDATE_KIND = "app-update-v3-2026"


  @dataclass(frozen=True)
  class AppUpdateCampaignResult:
      candidates: int
      sent: int
      skipped_already_sent: int
      skipped_no_tokens: int
      dry_run: bool


  def _build_app_update_copy() -> tuple[str, str]:
      return (
          "New features in FitFo 🎉",
          "We've added new features — open the app and check them out.",
      )


  def send_app_update_notifications(
      *,
      dry_run: bool = False,
      limit: Optional[int] = None,
  ) -> AppUpdateCampaignResult:
      """Send the app update push to all users with registered push tokens."""
      sent = 0
      skipped_already_sent = 0
      skipped_no_tokens = 0
      kind = APP_UPDATE_KIND
      notification_log_available = _notification_log_available()

      try:
          user_ids = list_user_ids_with_push_tokens(limit=limit)
      except Exception as exc:
          _LOG.warning("app_update_campaign: candidate query failed: %s", exc)
          return AppUpdateCampaignResult(
              candidates=0,
              sent=0,
              skipped_already_sent=0,
              skipped_no_tokens=0,
              dry_run=dry_run,
          )

      for user_id in user_ids:
          if notification_log_available and _already_sent(user_id=user_id, kind=kind):
              skipped_already_sent += 1
              continue

          tokens = list_expo_push_tokens_for_user(user_id)
          if not tokens:
              skipped_no_tokens += 1
              if not dry_run and notification_log_available:
                  _record_send(
                      user_id=user_id,
                      kind=kind,
                      sent_payload={"skipped": "no_push_tokens"},
                      expo_response=None,
                  )
              continue

          title, body = _build_app_update_copy()
          data: Dict[str, Any] = {
              "kind": kind,
              "deepLink": DEEP_LINK_WORKOUTS,
          }

          if dry_run:
              _LOG.info(
                  "app-update dry-run would send user=%s tokens=%s title=%r",
                  user_id,
                  len(tokens),
                  title,
              )
              sent += 1
              continue

          expo_response = expo_push.send_push(
              expo_push_tokens=tokens,
              title=title,
              body=body,
              data=data,
              log_label=f"app-update:user_id={user_id}",
          )
          if notification_log_available:
              _record_send(
                  user_id=user_id,
                  kind=kind,
                  sent_payload={"title": title, "body": body, "data": data},
                  expo_response=expo_response,
              )
          sent += 1

      if sent or skipped_already_sent or skipped_no_tokens:
          _LOG.info(
              "app-update: candidates=%s sent=%s skipped_sent=%s skipped_tokens=%s dry_run=%s",
              len(user_ids),
              sent,
              skipped_already_sent,
              skipped_no_tokens,
              dry_run,
          )

      return AppUpdateCampaignResult(
          candidates=len(user_ids),
          sent=sent,
          skipped_already_sent=skipped_already_sent,
          skipped_no_tokens=skipped_no_tokens,
          dry_run=dry_run,
      )


  def app_update_result_to_dict(result: AppUpdateCampaignResult) -> Mapping[str, Any]:
      return {
          "candidates": result.candidates,
          "sent": result.sent,
          "skipped_already_sent": result.skipped_already_sent,
          "skipped_no_tokens": result.skipped_no_tokens,
          "dry_run": result.dry_run,
      }


  def _notification_log_available() -> bool:
      try:
          subscription_state.has_notification_log(
              user_id="00000000-0000-0000-0000-000000000000",
              kind="probe",
              subscription_state_id=None,
          )
          return True
      except Exception as exc:
          _LOG.warning(
              "app_update_campaign: notification_log unavailable (sends won't be deduped): %s",
              exc,
          )
          return False


  def _already_sent(*, user_id: str, kind: str) -> bool:
      try:
          return subscription_state.has_notification_log(
              user_id=user_id,
              kind=kind,
              subscription_state_id=None,
          )
      except Exception:
          return False


  def _record_send(
      *,
      user_id: str,
      kind: str,
      sent_payload: Mapping[str, Any],
      expo_response: Optional[Mapping[str, Any]],
  ) -> None:
      try:
          subscription_state.insert_notification_log(
              user_id=user_id,
              kind=kind,
              subscription_state_id=None,
              sent_payload=sent_payload,
              expo_response=expo_response,
          )
      except Exception as exc:
          _LOG.warning(
              "app_update_campaign: failed to write notification_log user=%s: %s",
              user_id,
              exc,
          )
  ```

- [ ] **Step 4: Run the tests**

  ```bash
  cd apps/api && PYTHONPATH=. .venv/bin/pytest tests/test_app_update_campaign.py -v
  ```
  Expected: all 6 tests PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add apps/api/app/services/app_update_campaign.py apps/api/tests/test_app_update_campaign.py
  git commit -m "feat(notifications): app update broadcast campaign service"
  ```

---

## Task 2: Admin endpoint

**Files:**
- Modify: `apps/api/app/routers/admin_notifications.py`

Current content of `apps/api/app/routers/admin_notifications.py` for reference — the file has these imports and one endpoint (`/v2-winback`). You will ADD to it, not replace anything.

- [ ] **Step 1: Add imports at the top of `admin_notifications.py`**

  In `apps/api/app/routers/admin_notifications.py`, add to the existing import block:

  ```python
  from app.services.app_update_campaign import (
      app_update_result_to_dict,
      send_app_update_notifications,
  )
  ```

  Place it after the existing `from app.services.winback_campaign import (...)` block.

- [ ] **Step 2: Add the `AppUpdateRequest` model and endpoint**

  Append to `apps/api/app/routers/admin_notifications.py` (after the existing `/v2-winback` endpoint):

  ```python
  class AppUpdateRequest(BaseModel):
      dry_run: bool = Field(
          default=True,
          description="When true, counts eligible users without sending pushes.",
      )
      limit: Optional[int] = Field(
          default=None,
          ge=1,
          le=50_000,
          description="Optional cap for staged rollout.",
      )


  @router.post("/app-update", dependencies=[Depends(require_admin_users_access)])
  def send_app_update(body: AppUpdateRequest) -> dict[str, Any]:
      """Send (or preview) the app update announcement to all push-token holders.

      Always runs with dry_run=True by default — set dry_run=false to actually send.
      Idempotent: re-running with the same APP_UPDATE_KIND never double-sends.
      """
      result = send_app_update_notifications(dry_run=body.dry_run, limit=body.limit)
      return app_update_result_to_dict(result)
  ```

- [ ] **Step 3: Run the router test (smoke)**

  ```bash
  cd apps/api && PYTHONPATH=. .venv/bin/pytest tests/test_app_update_campaign.py -v
  ```
  Expected: still all 6 tests PASS (no regressions from the import change).

- [ ] **Step 4: Run the full suite**

  ```bash
  cd apps/api && PYTHONPATH=. .venv/bin/pytest -v 2>&1 | tail -15
  ```
  Expected: all existing tests pass (320+ pass, 1 pre-existing billing failure unrelated).

- [ ] **Step 5: Commit**

  ```bash
  git add apps/api/app/routers/admin_notifications.py
  git commit -m "feat(notifications): POST /admin/notifications/app-update endpoint"
  ```

---

## How to Use

**Preview (dry run — no pushes sent):**
```bash
curl -X POST https://<api-url>/admin/notifications/app-update \
  -H "Authorization: Bearer <ADMIN_API_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"dry_run": true}'
```

Expected response:
```json
{"candidates": 1234, "sent": 1234, "skipped_already_sent": 0, "skipped_no_tokens": 0, "dry_run": true}
```

**Actually send:**
```bash
curl -X POST https://<api-url>/admin/notifications/app-update \
  -H "Authorization: Bearer <ADMIN_API_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"dry_run": false}'
```

**Staged rollout (send to first 200 users):**
```bash
curl -X POST https://<api-url>/admin/notifications/app-update \
  -H "Authorization: Bearer <ADMIN_API_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"dry_run": false, "limit": 200}'
```

**Re-running is safe** — `notification_log` deduplication prevents double-sends. If you want to send a second campaign (e.g., different copy), change `APP_UPDATE_KIND` in `app_update_campaign.py` to a new string like `"app-update-v3-2026-jul"`.

---

## Self-Review

### Spec Coverage

| Requirement | Task |
|---|---|
| Push to users who haven't seen new version | Task 1 (broadcasts to all push-token holders — version not stored per-user) |
| "We have new features, come try it out" copy | Task 1 `_build_app_update_copy()` |
| Idempotent — can't accidentally double-send | Task 1 (`notification_log` dedup) |
| Admin-triggered | Task 2 (`/admin/notifications/app-update`) |
| Dry run to preview count before sending | Task 2 (`dry_run=True` default) |
| Staged rollout support | Task 2 (`limit` param) |
| Tests | Task 1 (6 unit tests) |

### Intentional Design Decision

The campaign targets **all push-token holders**, not only users on an older version. This is because app version is not currently stored in `user_push_tokens`. The message copy ("New features in FitFo — check them out") is appropriate for all users regardless of version. If precise version-based targeting is needed in the future, add an `app_version` column to `user_push_tokens` (updated on auth refresh) and add a `.lt("app_version_parsed", minimum_version)` filter in `list_user_ids_with_push_tokens`.
