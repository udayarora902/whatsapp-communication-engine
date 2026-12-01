-- CreateTable
CREATE TABLE "ad_conversions" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "sourceId" TEXT NOT NULL,
    "conversationId" UUID NOT NULL,
    "contactId" UUID NOT NULL,
    "orderId" TEXT NOT NULL,
    "revenueMinor" INTEGER NOT NULL,
    "currency" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_conversions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ad_conversions_organizationId_sourceId_createdAt_idx" ON "ad_conversions"("organizationId", "sourceId", "createdAt");

-- CreateIndex
CREATE INDEX "ad_conversions_conversationId_idx" ON "ad_conversions"("conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "ad_conversions_organizationId_orderId_key" ON "ad_conversions"("organizationId", "orderId");

-- AddForeignKey
ALTER TABLE "ad_conversions" ADD CONSTRAINT "ad_conversions_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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
