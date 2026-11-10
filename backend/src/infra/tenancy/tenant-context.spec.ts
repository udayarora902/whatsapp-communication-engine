import {
  currentTenant,
  currentTenantStore,
  runInTenantTransaction,
  runWithoutTenant,
  runWithTenant,
} from './tenant-context';

describe('TenantContext', () => {
  it('is empty outside a tenant scope', () => {
    expect(currentTenant()).toBeUndefined();
  });

  it('propagates the tenant across async boundaries', async () => {
    const seen = await runWithTenant('org-a', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return currentTenant();
    });
    expect(seen).toBe('org-a');
    expect(currentTenant()).toBeUndefined();
  });

  it('isolates concurrent scopes', async () => {
    const results = await Promise.all(
      ['org-a', 'org-b'].map((org) =>
        runWithTenant(org, async () => {
          await new Promise((resolve) => setTimeout(resolve, org === 'org-a' ? 10 : 1));
          return currentTenant();
        }),
      ),
    );
    expect(results).toEqual(['org-a', 'org-b']);
  });

  it('marks transaction scopes without losing the tenant', () => {
    runWithTenant('org-a', () => {
      expect(currentTenantStore()?.inTransaction).toBe(false);
      runInTenantTransaction(() => {
        expect(currentTenantStore()).toEqual({ organizationId: 'org-a', inTransaction: true });
      });
    });
    expect(runInTenantTransaction(() => currentTenantStore())).toBeUndefined();
  });

  it('can detach from the tenant deliberately', () => {
    runWithTenant('org-a', () => {
      expect(runWithoutTenant(() => currentTenant())).toBeUndefined();
    });
  });
});
