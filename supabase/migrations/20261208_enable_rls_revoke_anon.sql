-- Security hardening for the legacy Supabase backend.
--
-- The browser bundle still contains the Supabase URL + anon key. D1 is the
-- production source of truth; the Supabase path must therefore not be usable
-- by an unauthenticated anon key. This migration enables RLS on every public
-- table and revokes anon privileges. It intentionally makes the legacy
-- Supabase data API unavailable until explicit authenticated policies are
-- added. Apply with the Supabase CLI/SQL editor before exposing the project.

DO $$
DECLARE
  table_row record;
BEGIN
  FOR table_row IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_row.tablename);
  END LOOP;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon;
