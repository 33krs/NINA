-- Accent-insensitive patient search: unaccent('Muñoz') is 'Munoz'.
-- The extension is trusted (PostgreSQL 13+), so the database owner can create
-- it without a superuser. Nothing else uses it.
CREATE EXTENSION IF NOT EXISTS unaccent;

-- CREATE EXTENSION IF NOT EXISTS skips an extension that already exists, even
-- in a schema outside this connection's search_path, and then reports success
-- while every patient search would fail. Fail the deploy here instead.
DO $$
BEGIN
  IF unaccent(U&'\00F1') IS DISTINCT FROM 'n' THEN
    RAISE EXCEPTION 'unaccent() does not fold accents';
  END IF;
EXCEPTION WHEN undefined_function THEN
  RAISE EXCEPTION 'unaccent() is not on the search_path (%): install the extension in one of its schemas', current_schemas(false);
END
$$;
