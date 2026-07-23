-- Widen cancellation_feedback so every cancel surface (not just the public web
-- forms) can land here, and so reasons can be rolled up on a normalized code.
--
-- Motivation: mobile FitFo Pro cancel feedback previously only went to a Google
-- Sheet, invisible to the admin churn board. Routing it through
-- POST /feedback/cancellation with these columns unifies churn feedback in
-- Postgres and lets the dashboard tally a comparable reason across products.

alter table if exists public.cancellation_feedback
  add column if not exists user_id uuid,
  -- Which product they cancelled: 'pro' | 'coaching' | 'unknown'.
  add column if not exists product text,
  -- Which surface submitted this: e.g. 'web_cancelation_form',
  -- 'web_coaching_interview', 'mobile_pro_cancel'.
  add column if not exists source text,
  -- Canonical reason code (see normalize_reason_code in the API). Kept
  -- alongside the raw cancel_reason so we never lose the user's own words.
  add column if not exists reason_code text,
  add column if not exists platform text,
  add column if not exists app_version text;

create index if not exists cancellation_feedback_user_idx
  on public.cancellation_feedback (user_id);
create index if not exists cancellation_feedback_reason_code_idx
  on public.cancellation_feedback (reason_code);
create index if not exists cancellation_feedback_product_idx
  on public.cancellation_feedback (product);
