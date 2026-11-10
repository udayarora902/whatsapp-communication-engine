import { AsyncLocalStorage } from 'node:async_hooks';

export interface TenantStore {
  organizationId: string;
  // Set while an interactive or batched transaction already carries the tenant setting, so the
  // Prisma extension does not try to open a nested transaction for every statement.
  inTransaction: boolean;
}

const storage = new AsyncLocalStorage<TenantStore>();

// Runs fn with the organization bound to the current async execution chain.
export function runWithTenant<T>(organizationId: string, fn: () => T): T {
  return storage.run({ organizationId, inTransaction: false }, fn);
}

export function currentTenant(): string | undefined {
  return storage.getStore()?.organizationId;
}

export function currentTenantStore(): TenantStore | undefined {
  return storage.getStore();
}

// Marks the remainder of fn as already running inside a tenant scoped transaction.
export function runInTenantTransaction<T>(fn: () => T): T {
  const store = storage.getStore();
  if (!store) {
    return fn();
  }
  return storage.run({ ...store, inTransaction: true }, fn);
}

// Detaches fn from any tenant, for code that must deliberately see every organization.
export function runWithoutTenant<T>(fn: () => T): T {
  return storage.exit(fn);
}
