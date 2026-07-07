-- Jesse Wilson access codes — ALREADY APPLIED to production on Jul 6, 2026.
-- Kept for reference / re-runs.
--
-- NOTE: Jesse's coaching_coaches row uses handle 'jesse' (NOT 'jesse_wilson7').
-- Coach id: 3ef00ea6-a318-4c0c-a5a1-1cbc3e91dac0
--
-- The app's Coaching → "Have an access code?" screen redeems
-- coaching_entitlements.claim_code. Codes are entered with or without dashes.

-- Test code (admin): JWK3M7NP
-- Rhett's code:      JWR8V2NH

INSERT INTO public.coaching_entitlements (
  coach_id, email, status, access_active, granted_at, claim_code, created_at, updated_at
)
SELECT c.id, v.email, 'active', true, now(), v.code, now(), now()
FROM public.coaching_coaches AS c,
     (VALUES
        ('admin-test@fitfo.app', 'JWK3M7NP'),
        ('rhettreasons2008@gmail.com', 'JWR8V2NH')
     ) AS v(email, code)
WHERE c.id = '3ef00ea6-a318-4c0c-a5a1-1cbc3e91dac0'
  AND NOT EXISTS (
    SELECT 1 FROM public.coaching_entitlements e
    WHERE e.coach_id = c.id AND lower(e.email) = lower(v.email)
  );

-- Verify
SELECT claim_code, email, status, access_active
FROM public.coaching_entitlements
WHERE claim_code IN ('JWK3M7NP', 'JWR8V2NH');
