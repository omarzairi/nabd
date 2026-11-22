-- cnam-soap (S1, Java) — legacy CNAM + certified patient record (DPI). Password: env CNAM_DB_PASSWORD.
\getenv service_password CNAM_DB_PASSWORD
\if :{?service_password}
\else
  DO $$ BEGIN RAISE EXCEPTION 'CNAM_DB_PASSWORD is not set in the postgres container environment'; END $$;
\endif

CREATE ROLE cnam LOGIN PASSWORD :'service_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 20;
CREATE DATABASE cnam OWNER cnam ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE cnam FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE cnam TO cnam;

\unset service_password
