-- Accent-insensitive patient search: unaccent('Muñoz') is 'Munoz'.
-- The extension is trusted (PostgreSQL 13+), so the database owner can create
-- it without a superuser. Nothing depends on it except the patient search, and
-- DROP EXTENSION unaccent undoes this migration.
CREATE EXTENSION IF NOT EXISTS unaccent;
