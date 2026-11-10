import { Prisma, PrismaClient } from '@prisma/client';
import { currentTenantStore, runInTenantTransaction } from '../tenancy/tenant-context';

// Loosely typed handle on the generated $transaction so it can be re-invoked with any receiver.
type TransactionFn = (this: unknown, arg: unknown, options?: unknown) => Promise<unknown>;

interface RawExecutor {
  $executeRaw: PrismaClient['$executeRaw'];
}

const originalTransaction = PrismaClient.prototype.$transaction as unknown as TransactionFn;

export const TENANT_SETTING = 'app.organization_id';

// set_config with is_local = true scopes the value to the surrounding transaction, so a pooled
// connection never leaks one tenant's setting into the next request.
function setTenant(client: RawExecutor, organizationId: string) {
  return client.$executeRaw`SELECT set_config('app.organization_id', ${organizationId}, true)`;
}

// Interactive and batched transactions opened by application code get the tenant setting as their
// first statement. Statements inside them are then marked so the query extension does not open a
// nested transaction per operation.
export function installTenantTransactions(base: PrismaClient): void {
  const wrapped = function (this: unknown, arg: unknown, options?: unknown): Promise<unknown> {
    const store = currentTenantStore();
    if (this === base || !store || store.inTransaction) {
      return originalTransaction.call(this, arg, options);
    }
    const organizationId = store.organizationId;
    if (typeof arg === 'function') {
      const callback = arg as (tx: RawExecutor) => Promise<unknown>;
      const scoped = (tx: RawExecutor) =>
        runInTenantTransaction(async () => {
          await setTenant(tx, organizationId);
          return callback(tx);
        });
      return originalTransaction.call(this, scoped, options);
    }
    if (Array.isArray(arg)) {
      return runInTenantTransaction(() =>
        originalTransaction.call(this, [setTenant(base, organizationId), ...arg], options),
      ).then((results) => (results as unknown[]).slice(1));
    }
    return originalTransaction.call(this, arg, options);
  };
  Object.defineProperty(base, '$transaction', {
    value: wrapped,
    writable: true,
    configurable: true,
  });
}

// The pattern from Prisma's row level security example: every model and raw operation issued while
// a tenant is bound runs as a two statement batch, set_config first and the operation second.
export function tenantRlsExtension(base: PrismaClient) {
  return Prisma.defineExtension({
    name: 'tenant-rls',
    query: {
      async $allOperations({ args, query }) {
        const store = currentTenantStore();
        if (!store || store.inTransaction) {
          return query(args);
        }
        const results = (await runInTenantTransaction(() =>
          originalTransaction.call(base, [setTenant(base, store.organizationId), query(args)]),
        )) as unknown[];
        return results[1];
      },
    },
  });
}
