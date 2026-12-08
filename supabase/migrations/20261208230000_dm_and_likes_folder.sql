-- =============================================================================
-- Flake Direct Messages (Team DM Sharing) + Standard "Likes" Folder
-- Zero-downtime additive migration with strict RLS & performance indexes.
-- =============================================================================

-- 1. DIRECT MESSAGES TABLE
CREATE TABLE IF NOT EXISTS public.adtrack_direct_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  body text NOT NULL DEFAULT '',
  shared_ad_id text NULL REFERENCES public.adtrack_ads(id) ON DELETE SET NULL,
  shared_brand_id text NULL REFERENCES public.adtrack_brands(id) ON DELETE SET NULL,
  shared_snapshot jsonb NULL,
  read_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT adtrack_dm_has_content CHECK (
    length(trim(body)) > 0 OR shared_ad_id IS NOT NULL OR shared_brand_id IS NOT NULL
  )
);

COMMENT ON TABLE public.adtrack_direct_messages IS
  'Direct messages between Flake team members/colleagues for sharing ads, videos, and brands.';

-- 2. INDEXES (Pair chat history, unread inbox count, sent feed)
CREATE INDEX IF NOT EXISTS idx_adtrack_dm_pair_created
  ON public.adtrack_direct_messages (
    least(sender_id, recipient_id),
    greatest(sender_id, recipient_id),
    created_at DESC
  );

CREATE INDEX IF NOT EXISTS idx_adtrack_dm_recipient_unread
  ON public.adtrack_direct_messages (recipient_id, created_at DESC)
  WHERE read_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_adtrack_dm_sender_created
  ON public.adtrack_direct_messages (sender_id, created_at DESC);

-- 3. LEAST-PRIVILEGE GRANTS & STRICT RLS POLICIES
REVOKE ALL ON TABLE public.adtrack_direct_messages FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.adtrack_direct_messages TO authenticated;
GRANT ALL ON TABLE public.adtrack_direct_messages TO service_role;

ALTER TABLE public.adtrack_direct_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "DM participants can read messages" ON public.adtrack_direct_messages;
CREATE POLICY "DM participants can read messages"
  ON public.adtrack_direct_messages
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = sender_id OR (select auth.uid()) = recipient_id);

DROP POLICY IF EXISTS "DM sender can insert messages" ON public.adtrack_direct_messages;
CREATE POLICY "DM sender can insert messages"
  ON public.adtrack_direct_messages
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = sender_id);

DROP POLICY IF EXISTS "DM recipient can mark messages read" ON public.adtrack_direct_messages;
CREATE POLICY "DM recipient can mark messages read"
  ON public.adtrack_direct_messages
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = recipient_id)
  WITH CHECK ((select auth.uid()) = recipient_id);

DROP POLICY IF EXISTS "DM sender can delete own messages" ON public.adtrack_direct_messages;
CREATE POLICY "DM sender can delete own messages"
  ON public.adtrack_direct_messages
  FOR DELETE
  TO authenticated
  USING ((select auth.uid()) = sender_id);

-- 4. STANDARD "LIKES" FOLDER FOR EVERYONE + BACKFILL FAVORITED ADS
INSERT INTO public.adtrack_folders (id, name, description, accent_color, parent_id, created_at)
VALUES (
  'folder-likes',
  'Likes',
  'Alle videoer og annoncer du liker i Shorts',
  '#e11d48',
  NULL,
  '2026-01-01T00:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

UPDATE public.adtrack_ads
SET
  board_ids = CASE
    WHEN NOT ('folder-likes' = ANY(coalesce(board_ids, '{}'::text[])))
      THEN array_append(coalesce(board_ids, '{}'::text[]), 'folder-likes')
    ELSE board_ids
  END,
  payload = jsonb_set(
    coalesce(payload, '{}'::jsonb),
    '{board_ids}',
    to_jsonb(
      CASE
        WHEN NOT ('folder-likes' = ANY(coalesce(board_ids, '{}'::text[])))
          THEN array_append(coalesce(board_ids, '{}'::text[]), 'folder-likes')
        ELSE board_ids
      END
    ),
    true
  )
WHERE (payload->>'is_favorite')::boolean = true
  AND NOT ('folder-likes' = ANY(coalesce(board_ids, '{}'::text[])));

NOTIFY pgrst, 'reload schema';
