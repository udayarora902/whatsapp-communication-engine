-- Applies the tenant_isolation policy (see the rls_policies migration) to tables added since.
-- The block is idempotent: existing policies are dropped and recreated with the same predicate.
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
