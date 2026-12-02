-- =============================================================================
-- Flake Auth — User Profiles Table, Strict RLS Policies & Auth Sync Trigger
-- Zero-downtime additive migration for Supabase Google OAuth login.
-- =============================================================================

-- 1. PROFILES TABLE (1:1 with auth.users)
CREATE TABLE IF NOT EXISTS public.adtrack_profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text,
  full_name text,
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.adtrack_profiles IS
  'Authenticated Flake user profiles synced from Supabase Auth (Google OAuth).';

-- 2. LEAST-PRIVILEGE GRANTS & ROW LEVEL SECURITY
REVOKE ALL ON TABLE public.adtrack_profiles FROM PUBLIC, anon;
GRANT SELECT, UPDATE ON TABLE public.adtrack_profiles TO authenticated;
GRANT ALL ON TABLE public.adtrack_profiles TO service_role;

ALTER TABLE public.adtrack_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own profile" ON public.adtrack_profiles;
CREATE POLICY "Users can view own profile"
  ON public.adtrack_profiles
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = id);

DROP POLICY IF EXISTS "Users can update own profile" ON public.adtrack_profiles;
CREATE POLICY "Users can update own profile"
  ON public.adtrack_profiles
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = id)
  WITH CHECK ((select auth.uid()) = id);

-- 3. UPDATED_AT TRIGGER (search_path pinned to empty string)
CREATE OR REPLACE FUNCTION public.adtrack_profiles_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.adtrack_profiles_touch_updated_at() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adtrack_profiles_touch_updated_at() TO authenticated, postgres, service_role, supabase_auth_admin;

DROP TRIGGER IF EXISTS trg_adtrack_profiles_updated ON public.adtrack_profiles;
CREATE TRIGGER trg_adtrack_profiles_updated
  BEFORE UPDATE ON public.adtrack_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.adtrack_profiles_touch_updated_at();

-- 4. AUTO-POPULATE PROFILE ON NEW AUTH USER (Google OAuth metadata)
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_full_name text;
  v_avatar_url text;
BEGIN
  v_full_name := nullif(
    trim(coalesce(
      NEW.raw_user_meta_data->>'full_name',
      NEW.raw_user_meta_data->>'name',
      ''
    )),
    ''
  );

  v_avatar_url := nullif(
    trim(coalesce(
      NEW.raw_user_meta_data->>'avatar_url',
      NEW.raw_user_meta_data->>'picture',
      ''
    )),
    ''
  );

  INSERT INTO public.adtrack_profiles (id, email, full_name, avatar_url)
  VALUES (NEW.id, NEW.email, v_full_name, v_avatar_url)
  ON CONFLICT (id) DO UPDATE SET
    email = COALESCE(EXCLUDED.email, public.adtrack_profiles.email),
    full_name = COALESCE(EXCLUDED.full_name, public.adtrack_profiles.full_name),
    avatar_url = COALESCE(EXCLUDED.avatar_url, public.adtrack_profiles.avatar_url),
    updated_at = now();

  RETURN NEW;
END;
$$;

-- Never expose SECURITY DEFINER trigger function to anon/authenticated RPC callers
REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.handle_new_auth_user() TO postgres, service_role, supabase_auth_admin;

DROP TRIGGER IF EXISTS trg_on_auth_user_created ON auth.users;
CREATE TRIGGER trg_on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();

-- 5. IDEMPOTENT BACKFILL FOR ANY PRE-EXISTING AUTH USERS
INSERT INTO public.adtrack_profiles (id, email, full_name, avatar_url)
SELECT
  u.id,
  u.email,
  nullif(trim(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')), ''),
  nullif(trim(coalesce(u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'picture', '')), '')
FROM auth.users AS u
ON CONFLICT (id) DO NOTHING;

-- Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';
