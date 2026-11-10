-- Row level security as defense in depth for tenant isolation (ADR 0006).
--
-- Every table that carries an "organizationId" column gets one policy named tenant_isolation.
-- The policy is permissive whenever app.organization_id is unset or empty, which is the case for
-- every connection unless the application binds a tenant (security.rlsEnabled). When a tenant is
-- bound, rows of other organizations are invisible and cannot be written.
--
-- FORCE ROW LEVEL SECURITY makes the policies apply to the table owner too, because the
-- application normally connects as the role that owns the schema. Superusers and roles with
-- BYPASSRLS are never subject to row level security.
--
-- Tables whose "organizationId" is nullable (platform level audit entries, unmatched webhook
-- events) also admit rows without an organization, so tenant scoped requests can still write them.
--
-- Tables created by later migrations are not covered automatically; they must add the same policy.
DO $$
DECLARE
  target RECORD;
  tenant_match TEXT := '(current_setting(''app.organization_id'', true) IS NULL'
    || ' OR current_setting(''app.organization_id'', true) = '''''
    || ' OR "organizationId"::text = current_setting(''app.organization_id'', true)';
  predicate TEXT;
BEGIN
  FOR target IN
    SELECT c.table_name, c.is_nullable
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND c.column_name = 'organizationId'
      AND t.table_type = 'BASE TABLE'
    ORDER BY c.table_name
  LOOP
    IF target.is_nullable = 'YES' THEN
      predicate := tenant_match || ' OR "organizationId" IS NULL)';
    ELSE
      predicate := tenant_match || ')';
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', target.table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', target.table_name);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', target.table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON public.%I USING %s WITH CHECK %s',
      target.table_name,
      predicate,
      predicate
    );
  END LOOP;
END
$$;
