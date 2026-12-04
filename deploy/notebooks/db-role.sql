-- Read-only Postgres role for notebooks of one environment. Run by install.sh as the postgres superuser:
--   psql -d <database> -v db=<database> -v role=minerva_nb_prod -v password=... -f db-role.sql
-- Idempotent. Grants SELECT on an allow-list of business tables only: no users, sessions, tokens, AI chats,
-- activity log, jobs or cache. Plain table grants (not views) so Laravel migrations can still alter the tables.
\set ON_ERROR_STOP on

SELECT format('CREATE ROLE %I LOGIN', :'role')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'role') \gexec

ALTER ROLE :"role" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
    CONNECTION LIMIT 10 PASSWORD :'password';
ALTER ROLE :"role" SET default_transaction_read_only = on;
ALTER ROLE :"role" SET statement_timeout = '60s';
ALTER ROLE :"role" SET idle_in_transaction_session_timeout = '120s';
ALTER ROLE :"role" SET work_mem = '32MB';
ALTER ROLE :"role" SET temp_file_limit = '512MB';

-- Start from nothing on this database, then grant the allow-list.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM :"role";
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM :"role";
REVOKE CREATE ON SCHEMA public FROM :"role";
GRANT CONNECT ON DATABASE :"db" TO :"role";
GRANT USAGE ON SCHEMA public TO :"role";

SELECT format('GRANT SELECT ON public.%I TO %I', t, :'role')
FROM unnest(ARRAY[
    'tension_records', 'tension_comparisons',
    'stock_sheets', 'stock_sheet_rows', 'stock_taking_records',
    'finish_earlier_records',
    'creel_records', 'creel_types',
    'machine_types', 'machine_definitions',
    'torque_check_sheets', 'torque_check_readings',
    'reeds', 'reed_specs', 'reed_locations', 'reed_movements', 'reed_inspections', 'reed_repairs', 'reed_fabric_styles'
]) AS t
WHERE to_regclass('public.' || quote_ident(t)) IS NOT NULL \gexec
