'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Sheet } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/states';
import { apiFetch } from '@/lib/api/client';
import { FormError } from '../shared/section';
import { describeTeamError, TEAM_KEYS, type RoleView } from './api';

interface Catalog {
  all: string[];
  groups: Record<string, string[]>;
}

const schema = z.object({
  name: z.string().trim().min(2, 'Use at least 2 characters').max(60),
  key: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/, 'Lowercase letters, digits and underscores, starting with a letter'),
  description: z.string().trim().max(255).optional(),
  permissions: z.array(z.string()).min(1, 'Choose at least one permission'),
});
type Values = z.infer<typeof schema>;

function keyFromName(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^[^a-z]+/, '');
  return slug.slice(0, 41);
}

// "contacts:export" reads as "export"; the area is already the row heading.
function actionLabel(permission: string): string {
  return permission.split(':').slice(1).join(' ').replace(/_/g, ' ');
}

export function usePermissionCatalog() {
  return useQuery({ queryKey: ['settings', 'permission-catalog'], queryFn: () => apiFetch<Catalog>('/roles/permissions'), staleTime: Infinity });
}

export function RoleSheet({ role, open, onOpenChange }: { role: RoleView | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const catalog = usePermissionCatalog();
  const editing = !!role;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', key: '', description: '', permissions: ['org:read'] },
  });
  useEffect(() => {
    if (open) form.reset(role ? { name: role.name, key: role.key, description: role.description ?? '', permissions: role.permissions } : { name: '', key: '', description: '', permissions: ['org:read'] });
  }, [open, role, form]);
  const selected = new Set(useWatch({ control: form.control, name: 'permissions' }));
  const save = useMutation({
    mutationFn: (v: Values) =>
      editing
        ? apiFetch(`/roles/${role.id}`, { method: 'PATCH', json: { name: v.name, description: v.description || undefined, permissions: v.permissions } })
        : apiFetch('/roles', { method: 'POST', json: { ...v, description: v.description || undefined } }),
    onSuccess: () => {
      toast.success(editing ? 'Role saved' : 'Role created');
      void queryClient.invalidateQueries({ queryKey: TEAM_KEYS.roles });
      onOpenChange(false);
    },
  });

  function toggle(permission: string, on: boolean) {
    const next = new Set(selected);
    if (on) next.add(permission);
    else next.delete(permission);
    form.setValue('permissions', [...next], { shouldValidate: form.formState.isSubmitted, shouldDirty: true });
  }

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? `Edit ${role.name}` : 'New custom role'}
      description="Members with this role get exactly the permissions ticked below."
      className="w-[min(44rem,100vw)]"
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="role-form" variant="primary" loading={save.isPending}>{editing ? 'Save role' : 'Create role'}</Button>
        </>
      }
    >
      <form id="role-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4" noValidate>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Role name" error={form.formState.errors.name?.message}>
            <Input
              {...form.register('name', {
                onChange: (e) => !editing && !form.formState.dirtyFields.key && form.setValue('key', keyFromName(e.target.value)),
              })}
            />
          </Field>
          <Field label="Key" hint={editing ? 'Keys cannot change.' : 'Used by the API when inviting.'} error={form.formState.errors.key?.message}>
            <Input className="font-mono" disabled={editing} {...form.register('key')} />
          </Field>
        </div>
        <Field label="Description">
          <Input {...form.register('description')} />
        </Field>
        <fieldset className="grid gap-1">
          <legend className="mb-1 text-sm font-medium">Permissions</legend>
          {catalog.isPending ? <Skeleton className="h-40 w-full" /> : null}
          {catalog.isError ? <FormError message={describeTeamError(catalog.error)} /> : null}
          <div className="divide-y divide-rule border-y border-rule">
            {Object.entries(catalog.data?.groups ?? {}).map(([area, perms]) => (
              <div key={area} className="grid gap-1 py-2 sm:grid-cols-[9rem_1fr]">
                <span className="label-caps pt-0.5">{area}</span>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {perms.map((p) => (
                    <label key={p} className="inline-flex items-center gap-1.5 text-sm" title={p}>
                      <input type="checkbox" className="size-4 accent-spot" checked={selected.has(p)} onChange={(e) => toggle(p, e.target.checked)} aria-label={p} />
                      {actionLabel(p)}
                      <span className="text-2xs text-ink-muted">{p.split(':')[0] === area ? '' : p.split(':')[0]}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {form.formState.errors.permissions ? <FormError message={form.formState.errors.permissions.message} /> : null}
        </fieldset>
        <FormError message={save.error ? describeTeamError(save.error) : null} />
      </form>
    </Sheet>
  );
}
