-- =====================================================================================================================
-- Nabd — PostgreSQL bootstrap (design spec §12: one database + one role per service, logical isolation)
-- =====================================================================================================================
-- Executed once by the official image entrypoint, as the superuser, on an empty data directory, in file-name order.
-- The per-service scripts (01-…) read their passwords from the container environment with psql `\getenv`, so no
-- secret is ever written in this repository.
--
-- Isolation model (database-per-service on a shared instance):
--   * every service owns exactly one database through exactly one LOGIN role;
--   * CONNECT is revoked from PUBLIC on every database, then granted back to the owning role only;
--   * no service role is SUPERUSER, CREATEDB or CREATEROLE.
-- =====================================================================================================================

-- The maintenance database is reserved for the superuser (health checks, administration).
REVOKE ALL ON DATABASE postgres FROM PUBLIC;

-- template1 is the template every CREATE DATABASE copies: no service role needs to connect to it (least privilege,
-- same as `postgres`). Database ACLs are not copied, so the service databases created next keep their own grants.
REVOKE ALL ON DATABASE template1 FROM PUBLIC;
