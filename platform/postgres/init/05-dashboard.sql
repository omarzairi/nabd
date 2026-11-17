-- clinical-dashboard (S3, TypeScript) — CQRS read model fed by Kafka. Password: env DASHBOARD_DB_PASSWORD.
\getenv service_password DASHBOARD_DB_PASSWORD
\if :{?service_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'DASHBOARD_DB_PASSWORD is not set in the postgres container environment'; END $$;
\endif

CREATE ROLE dashboard LOGIN PASSWORD :'service_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 20;
CREATE DATABASE dashboard OWNER dashboard ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE dashboard FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE dashboard TO dashboard;

\unset service_password
