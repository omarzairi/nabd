-- telemetry (S4, Go) — devices, vitals windows, alerts. Password: env TELEMETRY_DB_PASSWORD.
\getenv service_password TELEMETRY_DB_PASSWORD
\if :{?service_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'TELEMETRY_DB_PASSWORD is not set in the postgres container environment'; END $$;
\endif

CREATE ROLE telemetry LOGIN PASSWORD :'service_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 20;
CREATE DATABASE telemetry OWNER telemetry ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE telemetry FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE telemetry TO telemetry;

\unset service_password
