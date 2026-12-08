-- Add nullable self-referencing parent_id to public.adtrack_folders for nested subfolders
ALTER TABLE public.adtrack_folders
  ADD COLUMN IF NOT EXISTS parent_id text NULL
  REFERENCES public.adtrack_folders(id) ON DELETE CASCADE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'adtrack_folders_not_self_parent'
      AND conrelid = 'public.adtrack_folders'::regclass
  ) THEN
    ALTER TABLE public.adtrack_folders
      ADD CONSTRAINT adtrack_folders_not_self_parent
      CHECK (parent_id IS NULL OR parent_id <> id);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_adtrack_folders_parent_id
  ON public.adtrack_folders (parent_id)
  WHERE parent_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
