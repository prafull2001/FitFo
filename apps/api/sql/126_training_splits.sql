-- Allow athletes to store more than one training split (e.g. Arnold + Upper/Lower rotation).
ALTER TABLE profile_onboarding
  ADD COLUMN IF NOT EXISTS training_splits text[];

UPDATE profile_onboarding
SET training_splits = ARRAY[training_split]::text[]
WHERE training_splits IS NULL
   OR cardinality(training_splits) = 0;
