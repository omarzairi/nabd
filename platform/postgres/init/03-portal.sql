-- patient-portal (S2, C#) — profiles, slots, appointments, prescriptions, dispatches, outbox.
-- Password: env PORTAL_DB_PASSWORD.
\getenv service_password PORTAL_DB_PASSWORD
\if :{?service_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'PORTAL_DB_PASSWORD is not set in the postgres container environment'; END $$;
\endif

CREATE ROLE portal LOGIN PASSWORD :'service_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 20;
CREATE DATABASE portal OWNER portal ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE portal FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE portal TO portal;

\unset service_password
