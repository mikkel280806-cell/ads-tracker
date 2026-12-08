-- =============================================================================
-- Flake Profile Language Preference — Google Cloud Translate Target Language
-- Zero-downtime additive migration on public.adtrack_profiles.
-- =============================================================================

ALTER TABLE public.adtrack_profiles
  ADD COLUMN IF NOT EXISTS company text,
  ADD COLUMN IF NOT EXISTS role text,
  ADD COLUMN IF NOT EXISTS default_market text NOT NULL DEFAULT 'ALL',
  ADD COLUMN IF NOT EXISTS preferred_language text NOT NULL DEFAULT 'en';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'adtrack_profiles_preferred_language_check'
      AND conrelid = 'public.adtrack_profiles'::regclass
  ) THEN
    ALTER TABLE public.adtrack_profiles
      ADD CONSTRAINT adtrack_profiles_preferred_language_check
      CHECK (preferred_language IN ('en'));
  END IF;
END
$$;

NOTIFY pgrst, 'reload schema';
