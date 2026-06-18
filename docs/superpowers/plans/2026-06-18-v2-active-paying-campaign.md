# V2 Active & Paying Users Push Campaign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Send a V2 launch push notification to users who are either active/paying subscribers OR have been active in the app in the last 7 days, with copy distinct from the general all-users broadcast.

**Architecture:** A new `list_active_paying_user_ids()` query function in `supabase_db.py` targets paying subscribers (via `revenuecat_users`) and recently active users (via `completed_workouts` / `saved_workouts`). A new campaign service (`v2_active_campaign.py`) follows the exact `app_update_campaign.py` pattern — idempotent via `notification_log`, admin-triggered with dry_run support, distinct `kind` so it never conflicts with the all-users broadcast.

**Tech Stack:** Python 3.11, FastAPI, Supabase Python SDK (postgrest), Expo Push API, `unittest` + `unittest.mock`

---

## File Map

| Action | Path | Responsibility |
|--------|------|----------------|
| Modify | `apps/api/app/services/supabase_db.py` | Add `list_active_paying_user_ids()` |
| Create | `apps/api/tests/test_active_paying_users.py` | Unit tests for the new query function |
| Create | `apps/api/app/services/v2_active_campaign.py` | Campaign logic: copy, send loop, result dataclass |
| Create | `apps/api/tests/test_v2_active_campaign.py` | Unit tests for campaign service |
| Modify | `apps/api/app/routers/admin_notifications.py` | Add `POST /admin/notifications/v2-active` |

---

## Background: how the existing targeting works

`apps/api/app/services/supabase_db.py` already has:

- `list_user_ids_with_push_tokens()` — returns every user with an Expo token (used by all-user broadcast)
- `list_churned_winback_user_ids()` — returns push-token users who are **not** active/trialing (used by winback)
- `_revenuecat_row_is_active_subscriber(row, *, now)` — returns True if `subscription_status` is `active`/`trialing` or cancelled-but-not-expired
- `_profile_has_timed_pro_bypass(profile, *, now)` — returns True if user has `creator_pass_redeemed_at` or a live `creator_code_trial_expires_at`

`list_active_paying_user_ids()` will be the **inverse** of `list_churned_winback_user_ids()`, plus "recently active" users detected from `completed_workouts` and `saved_workouts`.

---

## Task 1: `list_active_paying_user_ids` in supabase_db.py

**Files:**
- Modify: `apps/api/app/services/supabase_db.py` (append after `list_churned_winback_user_ids`)
- Create: `apps/api/tests/test_active_paying_users.py`

- [ ] **Step 1: Write the failing tests**

  Create `apps/api/tests/test_active_paying_users.py`:

  ```python
  """Tests for list_active_paying_user_ids candidate selection."""

  from __future__ import annotations

  from unittest.mock import MagicMock

  from app.services import supabase_db


  def _make_fake_supa(
      *,
      rc_rows=None,
      profile_rows=None,
      completed_rows=None,
      saved_rows=None,
  ):
      """Return a MagicMock Supabase client for the four tables queried."""
      rc_rows = rc_rows or []
      profile_rows = profile_rows or []
      completed_rows = completed_rows or []
      saved_rows = saved_rows or []

      fake = MagicMock()

      def table(name: str) -> MagicMock:
          chain = MagicMock()
          if name == "revenuecat_users":
              chain.select.return_value.in_.return_value.execute.return_value.data = rc_rows
          elif name == "profiles":
              chain.select.return_value.in_.return_value.execute.return_value.data = profile_rows
          elif name == "completed_workouts":
              chain.select.return_value.in_.return_value.gte.return_value.execute.return_value.data = completed_rows
          elif name == "saved_workouts":
              chain.select.return_value.in_.return_value.gte.return_value.execute.return_value.data = saved_rows
          return chain

      fake.table.side_effect = table
      return fake


  def test_includes_active_subscriber(monkeypatch) -> None:
      monkeypatch.setattr(
          supabase_db,
          "list_user_ids_with_push_tokens",
          lambda: ["active-sub", "no-sub"],
      )
      monkeypatch.setattr(supabase_db, "get_supabase", lambda: _make_fake_supa(
          rc_rows=[
              {
                  "supabase_user_id": "active-sub",
                  "subscription_status": "active",
                  "expires_at": "2999-01-01T00:00:00Z",
                  "trial_started_at": None,
              },
          ],
          profile_rows=[
              {"id": "active-sub"},
              {"id": "no-sub"},
          ],
      ))

      result = supabase_db.list_active_paying_user_ids()

      assert "active-sub" in result
      assert "no-sub" not in result


  def test_includes_trialing_subscriber(monkeypatch) -> None:
      monkeypatch.setattr(
          supabase_db,
          "list_user_ids_with_push_tokens",
          lambda: ["trialing-user"],
      )
      monkeypatch.setattr(supabase_db, "get_supabase", lambda: _make_fake_supa(
          rc_rows=[
              {
                  "supabase_user_id": "trialing-user",
                  "subscription_status": "trialing",
                  "expires_at": "2999-01-01T00:00:00Z",
                  "trial_started_at": "2026-06-01T00:00:00Z",
              },
          ],
          profile_rows=[{"id": "trialing-user"}],
      ))

      result = supabase_db.list_active_paying_user_ids()
      assert "trialing-user" in result


  def test_includes_recently_active_non_subscriber(monkeypatch) -> None:
      monkeypatch.setattr(
          supabase_db,
          "list_user_ids_with_push_tokens",
          lambda: ["active-user", "inactive-user"],
      )
      monkeypatch.setattr(supabase_db, "get_supabase", lambda: _make_fake_supa(
          profile_rows=[
              {"id": "active-user"},
              {"id": "inactive-user"},
          ],
          # active-user has a recent completed workout
          completed_rows=[{"user_id": "active-user"}],
      ))

      result = supabase_db.list_active_paying_user_ids()
      assert "active-user" in result
      assert "inactive-user" not in result


  def test_includes_user_with_recent_saved_workout(monkeypatch) -> None:
      monkeypatch.setattr(
          supabase_db,
          "list_user_ids_with_push_tokens",
          lambda: ["saver"],
      )
      monkeypatch.setattr(supabase_db, "get_supabase", lambda: _make_fake_supa(
          profile_rows=[{"id": "saver"}],
          saved_rows=[{"user_id": "saver"}],
      ))

      result = supabase_db.list_active_paying_user_ids()
      assert "saver" in result


  def test_excludes_inactive_non_subscriber(monkeypatch) -> None:
      monkeypatch.setattr(
          supabase_db,
          "list_user_ids_with_push_tokens",
          lambda: ["ghost"],
      )
      monkeypatch.setattr(supabase_db, "get_supabase", lambda: _make_fake_supa(
          rc_rows=[
              {
                  "supabase_user_id": "ghost",
                  "subscription_status": "expired",
                  "expires_at": "2020-01-01T00:00:00Z",
                  "trial_started_at": "2019-01-01T00:00:00Z",
              },
          ],
          profile_rows=[{"id": "ghost"}],
      ))

      result = supabase_db.list_active_paying_user_ids()
      assert "ghost" not in result


  def test_limit_caps_results(monkeypatch) -> None:
      monkeypatch.setattr(
          supabase_db,
          "list_user_ids_with_push_tokens",
          lambda: ["u1", "u2", "u3"],
      )
      monkeypatch.setattr(supabase_db, "get_supabase", lambda: _make_fake_supa(
          profile_rows=[{"id": "u1"}, {"id": "u2"}, {"id": "u3"}],
          completed_rows=[{"user_id": "u1"}, {"user_id": "u2"}, {"user_id": "u3"}],
      ))

      result = supabase_db.list_active_paying_user_ids(limit=2)
      assert len(result) == 2


  def test_empty_push_tokens_returns_empty(monkeypatch) -> None:
      monkeypatch.setattr(
          supabase_db,
          "list_user_ids_with_push_tokens",
          lambda: [],
      )
      result = supabase_db.list_active_paying_user_ids()
      assert result == []
  ```

- [ ] **Step 2: Run test — expect AttributeError**

  ```bash
  cd apps/api && PYTHONPATH=. .venv/bin/pytest tests/test_active_paying_users.py -v 2>&1 | head -15
  ```
  Expected: `AttributeError: module 'app.services.supabase_db' has no attribute 'list_active_paying_user_ids'`

- [ ] **Step 3: Add `list_active_paying_user_ids` to `supabase_db.py`**

  Open `apps/api/app/services/supabase_db.py`. Find the `list_churned_winback_user_ids` function and append the new function **directly after it** (after its closing `return candidates` line).

  Add this function:

  ```python
  def list_active_paying_user_ids(
      *,
      active_since_days: int = 7,
      limit: Optional[int] = None,
  ) -> List[str]:
      """Push-enabled users who are active/paying subscribers OR recently active in the app.

      Includes:
      - Active or trialing subscribers (via revenuecat_users)
      - Creator pass / creator code trial holders (via profiles)
      - Users who completed or saved a workout in the last ``active_since_days`` days

      Excludes users without any push token registered.
      """
      from datetime import timedelta

      now = datetime.now(timezone.utc)
      cutoff_iso = (now - timedelta(days=active_since_days)).isoformat()

      push_user_ids = list_user_ids_with_push_tokens()
      if not push_user_ids:
          return []

      supa = get_supabase()
      rc_by_user: Dict[str, Dict[str, Any]] = {}
      profile_by_user: Dict[str, Dict[str, Any]] = {}
      recently_active: set[str] = set()
      chunk_size = 200

      for offset in range(0, len(push_user_ids), chunk_size):
          chunk = push_user_ids[offset : offset + chunk_size]

          # Subscription state
          rc_result = (
              supa.table("revenuecat_users")
              .select(
                  "supabase_user_id, subscription_status, expires_at, trial_started_at"
              )
              .in_("supabase_user_id", chunk)
              .execute()
          )
          for row in rc_result.data or []:
              uid = str(row.get("supabase_user_id") or "").strip()
              if uid:
                  rc_by_user[uid] = row

          # Creator pass / code
          profile_fields = "id, creator_pass_redeemed_at"
          try:
              profile_result = (
                  supa.table("profiles")
                  .select(f"{profile_fields}, creator_code_trial_expires_at")
                  .in_("id", chunk)
                  .execute()
              )
          except Exception:
              profile_result = (
                  supa.table("profiles")
                  .select(profile_fields)
                  .in_("id", chunk)
                  .execute()
              )
          for row in profile_result.data or []:
              uid = str(row.get("id") or "").strip()
              if uid:
                  profile_by_user[uid] = row

          # Recently active: completed workouts
          completed_result = (
              supa.table("completed_workouts")
              .select("user_id")
              .in_("user_id", chunk)
              .gte("completed_at", cutoff_iso)
              .execute()
          )
          for row in completed_result.data or []:
              uid = str(row.get("user_id") or "").strip()
              if uid:
                  recently_active.add(uid)

          # Recently active: saved workouts
          saved_result = (
              supa.table("saved_workouts")
              .select("user_id")
              .in_("user_id", chunk)
              .gte("created_at", cutoff_iso)
              .execute()
          )
          for row in saved_result.data or []:
              uid = str(row.get("user_id") or "").strip()
              if uid:
                  recently_active.add(uid)

      candidates: List[str] = []
      for user_id in push_user_ids:
          rc_row = rc_by_user.get(user_id)
          profile = profile_by_user.get(user_id) or {}

          is_paying = (
              rc_row is not None and _revenuecat_row_is_active_subscriber(rc_row, now=now)
          ) or _profile_has_timed_pro_bypass(profile, now=now)

          if is_paying or user_id in recently_active:
              candidates.append(user_id)
              if limit is not None and len(candidates) >= limit:
                  break

      return candidates
  ```

  Also verify that `timedelta` is already imported at the top of `supabase_db.py` (it should be — look for `from datetime import datetime, timedelta, timezone`). If `timedelta` is already imported at module level, remove the `from datetime import timedelta` line from inside the function body and keep just the function logic.

- [ ] **Step 4: Run tests**

  ```bash
  cd apps/api && PYTHONPATH=. .venv/bin/pytest tests/test_active_paying_users.py -v
  ```
  Expected: all 7 tests PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add apps/api/app/services/supabase_db.py apps/api/tests/test_active_paying_users.py
  git commit -m "feat(notifications): list_active_paying_user_ids — paying + recently active users"
  ```

---

## Task 2: Campaign service v2_active_campaign.py

**Files:**
- Create: `apps/api/app/services/v2_active_campaign.py`
- Create: `apps/api/tests/test_v2_active_campaign.py`

- [ ] **Step 1: Write the failing tests**

  Create `apps/api/tests/test_v2_active_campaign.py`:

  ```python
  """Tests for the V2 active/paying users push campaign."""

  from __future__ import annotations

  import unittest
  from typing import Any, Dict, List, Optional, Tuple
  from unittest.mock import patch

  from app.services import v2_active_campaign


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


  class V2ActiveCampaignTests(unittest.TestCase):
      def setUp(self) -> None:
          self.recorder = _Recorder()
          self._patches = [
              patch.object(
                  v2_active_campaign.subscription_state,
                  "has_notification_log",
                  self.recorder.has_log_fn,
              ),
              patch.object(
                  v2_active_campaign.subscription_state,
                  "insert_notification_log",
                  self.recorder.insert_log_fn,
              ),
              patch.object(
                  v2_active_campaign,
                  "list_expo_push_tokens_for_user",
                  self.recorder.list_tokens,
              ),
              patch.object(
                  v2_active_campaign.expo_push,
                  "send_push",
                  self.recorder.send_push_fn,
              ),
          ]
          for p in self._patches:
              p.start()

      def tearDown(self) -> None:
          for p in self._patches:
              p.stop()

      def test_sends_to_active_paying_users(self) -> None:
          self.recorder.tokens_by_user["paying-1"] = ["ExponentPushToken[abc]"]
          self.recorder.tokens_by_user["paying-2"] = ["ExponentPushToken[def]"]
          with patch.object(
              v2_active_campaign,
              "list_active_paying_user_ids",
              return_value=["paying-1", "paying-2"],
          ):
              result = v2_active_campaign.send_v2_active_notifications()

          self.assertEqual(result.candidates, 2)
          self.assertEqual(result.sent, 2)
          self.assertEqual(len(self.recorder.push_sends), 2)
          msg = self.recorder.push_sends[0]
          self.assertIn("FitFo", msg["title"])
          # Copy must differ from the all-users broadcast ("New features in FitFo 🎉")
          self.assertNotEqual(msg["title"], "New features in FitFo 🎉")
          self.assertEqual(msg["data"]["kind"], v2_active_campaign.V2_ACTIVE_KIND)
          self.assertEqual(msg["data"]["deepLink"], v2_active_campaign.DEEP_LINK_WORKOUTS)

      def test_idempotent_second_run(self) -> None:
          self.recorder.tokens_by_user["user-1"] = ["ExponentPushToken[abc]"]
          with patch.object(
              v2_active_campaign,
              "list_active_paying_user_ids",
              return_value=["user-1"],
          ):
              v2_active_campaign.send_v2_active_notifications()
              result = v2_active_campaign.send_v2_active_notifications()

          self.assertEqual(result.sent, 0)
          self.assertEqual(result.skipped_already_sent, 1)
          self.assertEqual(len(self.recorder.push_sends), 1)

      def test_dry_run_does_not_send_or_log(self) -> None:
          self.recorder.tokens_by_user["user-1"] = ["ExponentPushToken[abc]"]
          with patch.object(
              v2_active_campaign,
              "list_active_paying_user_ids",
              return_value=["user-1"],
          ):
              result = v2_active_campaign.send_v2_active_notifications(dry_run=True)

          self.assertEqual(result.sent, 1)
          self.assertTrue(result.dry_run)
          self.assertEqual(len(self.recorder.push_sends), 0)
          self.assertEqual(len(self.recorder.log_inserts), 0)

      def test_skips_users_with_no_tokens(self) -> None:
          self.recorder.tokens_by_user["user-2"] = ["ExponentPushToken[def]"]
          with patch.object(
              v2_active_campaign,
              "list_active_paying_user_ids",
              return_value=["user-1", "user-2"],
          ):
              result = v2_active_campaign.send_v2_active_notifications()

          self.assertEqual(result.candidates, 2)
          self.assertEqual(result.sent, 1)
          self.assertEqual(result.skipped_no_tokens, 1)

      def test_kind_differs_from_all_users_broadcast(self) -> None:
          from app.services.app_update_campaign import APP_UPDATE_KIND
          self.assertNotEqual(v2_active_campaign.V2_ACTIVE_KIND, APP_UPDATE_KIND)

      def test_limit_passed_through(self) -> None:
          with patch.object(
              v2_active_campaign,
              "list_active_paying_user_ids",
              return_value=[],
          ) as mock_fn:
              v2_active_campaign.send_v2_active_notifications(limit=50)

          mock_fn.assert_called_once_with(limit=50)


  if __name__ == "__main__":
      unittest.main()
  ```

- [ ] **Step 2: Run test — expect ImportError**

  ```bash
  cd apps/api && PYTHONPATH=. .venv/bin/pytest tests/test_v2_active_campaign.py -v 2>&1 | head -10
  ```
  Expected: `ModuleNotFoundError: No module named 'app.services.v2_active_campaign'`

- [ ] **Step 3: Create `apps/api/app/services/v2_active_campaign.py`**

  ```python
  """V2 launch push campaign targeting active and paying users.

  Targets users who are active/paying subscribers OR have been active in the app
  in the last 7 days (completed or saved a workout). Idempotent via
  notification_log (user_id, kind, subscription_state_id=NULL).

  Copy is intentionally distinct from the all-users broadcast (app_update_campaign).
  Trigger via POST /admin/notifications/v2-active (dry_run=true to preview).
  """
  from __future__ import annotations

  import logging
  from dataclasses import dataclass
  from typing import Any, Dict, Mapping, Optional

  from app.services import expo_push, subscription_state
  from app.services.supabase_db import (
      list_active_paying_user_ids,
      list_expo_push_tokens_for_user,
  )

  _LOG = logging.getLogger(__name__)

  DEEP_LINK_WORKOUTS = "fitfo://workouts"
  V2_ACTIVE_KIND = "v2-active-launch-2026"


  @dataclass(frozen=True)
  class V2ActiveCampaignResult:
      candidates: int
      sent: int
      skipped_already_sent: int
      skipped_no_tokens: int
      dry_run: bool


  def _build_v2_active_copy() -> tuple[str, str]:
      return (
          "FitFo just got a major upgrade ⚡",
          "The app is completely rebuilt — open it and see the difference for yourself.",
      )


  def send_v2_active_notifications(
      *,
      dry_run: bool = False,
      limit: Optional[int] = None,
  ) -> V2ActiveCampaignResult:
      """Send the V2 launch push to active/paying users."""
      sent = 0
      skipped_already_sent = 0
      skipped_no_tokens = 0
      kind = V2_ACTIVE_KIND
      notification_log_available = _notification_log_available()

      try:
          user_ids = list_active_paying_user_ids(limit=limit)
      except Exception as exc:
          _LOG.warning("v2_active_campaign: candidate query failed: %s", exc)
          return V2ActiveCampaignResult(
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

          title, body = _build_v2_active_copy()
          data: Dict[str, Any] = {
              "kind": kind,
              "deepLink": DEEP_LINK_WORKOUTS,
          }

          if dry_run:
              _LOG.info(
                  "v2-active dry-run would send user=%s tokens=%s title=%r",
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
              log_label=f"v2-active:user_id={user_id}",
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
              "v2-active: candidates=%s sent=%s skipped_sent=%s skipped_tokens=%s dry_run=%s",
              len(user_ids),
              sent,
              skipped_already_sent,
              skipped_no_tokens,
              dry_run,
          )

      return V2ActiveCampaignResult(
          candidates=len(user_ids),
          sent=sent,
          skipped_already_sent=skipped_already_sent,
          skipped_no_tokens=skipped_no_tokens,
          dry_run=dry_run,
      )


  def v2_active_result_to_dict(result: V2ActiveCampaignResult) -> Mapping[str, Any]:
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
              "v2_active_campaign: notification_log unavailable (sends won't be deduped): %s",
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
              "v2_active_campaign: failed to write notification_log user=%s: %s",
              user_id,
              exc,
          )
  ```

- [ ] **Step 4: Run the tests**

  ```bash
  cd apps/api && PYTHONPATH=. .venv/bin/pytest tests/test_v2_active_campaign.py -v
  ```
  Expected: all 6 tests PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add apps/api/app/services/v2_active_campaign.py apps/api/tests/test_v2_active_campaign.py
  git commit -m "feat(notifications): v2_active_campaign — paying + recently active users"
  ```

---

## Task 3: Admin endpoint

**Files:**
- Modify: `apps/api/app/routers/admin_notifications.py`

- [ ] **Step 1: Add imports**

  In `apps/api/app/routers/admin_notifications.py`, add to the existing import block (after the `app_update_campaign` import):

  ```python
  from app.services.v2_active_campaign import (
      send_v2_active_notifications,
      v2_active_result_to_dict,
  )
  ```

- [ ] **Step 2: Add model + endpoint**

  Append after the existing `send_app_update` endpoint:

  ```python
  class V2ActiveRequest(BaseModel):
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


  @router.post("/v2-active", dependencies=[Depends(require_admin_users_access)])
  def send_v2_active(body: V2ActiveRequest) -> dict[str, Any]:
      """Send (or preview) the V2 launch push to active/paying users.

      Targets active subscribers, trialing subscribers, creator pass holders,
      and users who completed or saved a workout in the last 7 days.
      Idempotent — re-running never double-sends (V2_ACTIVE_KIND dedup).
      """
      result = send_v2_active_notifications(dry_run=body.dry_run, limit=body.limit)
      return v2_active_result_to_dict(result)
  ```

- [ ] **Step 3: Run full suite**

  ```bash
  cd apps/api && PYTHONPATH=. .venv/bin/pytest tests/test_active_paying_users.py tests/test_v2_active_campaign.py tests/test_winback_campaign.py tests/test_app_update_campaign.py -v
  ```
  Expected: all tests PASS.

- [ ] **Step 4: Commit**

  ```bash
  git add apps/api/app/routers/admin_notifications.py
  git commit -m "feat(notifications): POST /admin/notifications/v2-active endpoint"
  ```

---

## How to Use

**Preview (dry run — no pushes sent):**
```bash
curl -X POST https://<api-url>/admin/notifications/v2-active \
  -H "Authorization: Bearer <ADMIN_API_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"dry_run": true}'
```

Response:
```json
{"candidates": 342, "sent": 342, "skipped_already_sent": 0, "skipped_no_tokens": 0, "dry_run": true}
```

**Actually send:**
```bash
curl -X POST https://<api-url>/admin/notifications/v2-active \
  -H "Authorization: Bearer <ADMIN_API_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"dry_run": false}'
```

**Staged rollout (first 100 users):**
```bash
curl -X POST https://<api-url>/admin/notifications/v2-active \
  -H "Authorization: Bearer <ADMIN_API_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"dry_run": false, "limit": 100}'
```

**Re-running is safe** — `notification_log` deduplication on `V2_ACTIVE_KIND = "v2-active-launch-2026"` prevents double-sends.

**To run a second campaign** (e.g., different copy), change `V2_ACTIVE_KIND` in `v2_active_campaign.py` to a new string.

---

## Self-Review

### Spec Coverage

| Requirement | Task |
|---|---|
| Target paying/active subscribers | Task 1 (`_revenuecat_row_is_active_subscriber`) |
| Target recently active users (last 7 days) | Task 1 (`completed_workouts` + `saved_workouts` cutoff) |
| Copy different from all-users broadcast | Task 2 (`_build_v2_active_copy`, test asserts title differs) |
| Idempotent — no double-sends | Task 2 (`notification_log` with `V2_ACTIVE_KIND`) |
| Admin-triggered with dry_run | Task 3 (`/admin/notifications/v2-active`, default `dry_run=True`) |
| Staged rollout via `limit` | Tasks 2 + 3 |
| Tests | Tasks 1 + 2 (13 total unit tests) |

### Type Consistency

- `list_active_paying_user_ids()` defined in Task 1 → imported in Task 2 as `from app.services.supabase_db import list_active_paying_user_ids` ✓
- `V2_ACTIVE_KIND` defined in Task 2 → referenced in test as `v2_active_campaign.V2_ACTIVE_KIND` ✓
- `V2ActiveCampaignResult` defined in Task 2 → `v2_active_result_to_dict` accepts it ✓
- `send_v2_active_notifications` defined in Task 2 → imported in Task 3 ✓
- `v2_active_result_to_dict` defined in Task 2 → imported in Task 3 ✓
