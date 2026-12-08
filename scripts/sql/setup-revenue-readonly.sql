-- Run as the database owner. Do not execute against an unidentified database.
-- Never revoke privileges from PUBLIC here: that can break existing applications.
\set ON_ERROR_STOP on
\getenv ro_password REVENUE_RO_PASSWORD
SELECT :'ro_password' ~ '^[0-9a-f]{64}$' AS strong_password \gset
\if :strong_password
\else
DO $$ BEGIN RAISE EXCEPTION 'Missing or invalid read-only password'; END $$;
\endif

BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'revenue_os_ro') THEN
    CREATE ROLE revenue_os_ro NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_auth_members m
    JOIN pg_roles r ON r.oid IN (m.member, m.roleid)
    WHERE r.rolname = 'revenue_os_ro'
  ) THEN
    RAISE EXCEPTION 'Dedicated read-only role must have no role memberships';
  END IF;
END $$;
ALTER ROLE revenue_os_ro LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD :'ro_password';
ALTER ROLE revenue_os_ro SET default_transaction_read_only = on;
SELECT current_database() AS database_name \gset
REVOKE ALL ON DATABASE :"database_name" FROM revenue_os_ro;
GRANT CONNECT ON DATABASE :"database_name" TO revenue_os_ro;
REVOKE ALL ON SCHEMA public FROM revenue_os_ro;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM revenue_os_ro;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM revenue_os_ro;
GRANT USAGE ON SCHEMA public TO revenue_os_ro;
GRANT SELECT ON TABLE public.hara_proposals, public.hara_performance, public.subscription_plans,
  public.customer_subscriptions, public.subscription_invoices, public.cross_sell_rules,
  public.cross_sell_recommendations, public.expansion_chancen TO revenue_os_ro;
DO $$
BEGIN
  IF has_schema_privilege('revenue_os_ro', 'public', 'CREATE') OR EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname <> 'information_schema' AND n.nspname !~ '^pg_' AND c.relkind IN ('r','p','v','m','f')
      AND (
        has_table_privilege('revenue_os_ro', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
        OR has_any_column_privilege('revenue_os_ro', c.oid, 'INSERT,UPDATE,REFERENCES')
        OR ((n.nspname <> 'public' OR c.relname NOT IN ('hara_proposals','hara_performance','subscription_plans',
          'customer_subscriptions','subscription_invoices','cross_sell_rules','cross_sell_recommendations','expansion_chancen'))
          AND has_any_column_privilege('revenue_os_ro', c.oid, 'SELECT'))
      )
  ) THEN RAISE EXCEPTION 'Inherited or owner access violates read-only contract'; END IF;
END $$;
COMMIT;
