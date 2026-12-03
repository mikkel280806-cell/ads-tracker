-- =============================================================================
-- Flake Profile & Settings — Workspace Preferences Columns & Resilient Upsert RLS
-- Zero-downtime additive migration on public.adtrack_profiles.
-- =============================================================================

ALTER TABLE public.adtrack_profiles
  ADD COLUMN IF NOT EXISTS company text,
  ADD COLUMN IF NOT EXISTS role text,
  ADD COLUMN IF NOT EXISTS default_market text NOT NULL DEFAULT 'ALL';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'adtrack_profiles_default_market_check'
      AND conrelid = 'public.adtrack_profiles'::regclass
  ) THEN
    ALTER TABLE public.adtrack_profiles
      ADD CONSTRAINT adtrack_profiles_default_market_check
      CHECK (default_market IN ('ALL', 'DK', 'US'));
  END IF;
END
$$;

-- Allow authenticated users to self-insert their own profile row if missing
GRANT INSERT ON TABLE public.adtrack_profiles TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'adtrack_profiles'
      AND policyname = 'Users can insert own profile'
  ) THEN
    CREATE POLICY "Users can insert own profile"
      ON public.adtrack_profiles
      FOR INSERT
      TO authenticated
      WITH CHECK ((select auth.uid()) = id);
  END IF;
END
$$;

-- Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';
