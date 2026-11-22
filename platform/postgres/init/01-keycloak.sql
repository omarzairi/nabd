-- Keycloak (IAM) — realm `nabd` storage. Password: env KEYCLOAK_DB_PASSWORD.
\getenv service_password KEYCLOAK_DB_PASSWORD
\if :{?service_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'KEYCLOAK_DB_PASSWORD is not set in the postgres container environment'; END $$;
\endif

CREATE ROLE keycloak LOGIN PASSWORD :'service_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 30;
CREATE DATABASE keycloak OWNER keycloak ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE keycloak FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE keycloak TO keycloak;

\unset service_password
