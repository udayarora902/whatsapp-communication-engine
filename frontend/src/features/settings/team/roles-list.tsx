'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { ApiError, apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { Section } from '../shared/section';
import { describeTeamError, TEAM_KEYS, useRoles, type RoleView } from './api';
import { RoleSheet } from './role-sheet';

function RoleRows({ roles, onEdit, onDelete }: { roles: RoleView[]; onEdit?: (r: RoleView) => void; onDelete?: (r: RoleView) => void }) {
  return (
    <Table>
      <THead>
        <tr>
          <Th>Role</Th>
          <Th className="hidden md:table-cell">What it can do</Th>
          <Th className="w-24 text-right">Permissions</Th>
          {onEdit ? <Th className="w-40"><span className="sr-only">Actions</span></Th> : null}
        </tr>
      </THead>
      <TBody>
        {roles.map((r) => (
          <Tr key={r.id}>
            <Td>
              <span className="run-in">{r.name}</span> <span className="font-mono text-2xs text-ink-muted">{r.key}</span>
            </Td>
            <Td className="hidden text-ink-soft md:table-cell">{r.description}</Td>
            <Td className="text-right tabular-nums">{r.permissions.length}</Td>
            {onEdit ? (
              <Td className="text-right">
                <div className="flex justify-end gap-1">
                  <Button size="sm" onClick={() => onEdit(r)}>Edit</Button>
                  <Button size="sm" variant="danger" onClick={() => onDelete?.(r)}>Delete</Button>
                </div>
              </Td>
            ) : null}
          </Tr>
        ))}
      </TBody>
    </Table>
  );
}

export function RolesList() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const roles = useRoles();
  const [editing, setEditing] = useState<RoleView | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [deleting, setDeleting] = useState<RoleView | null>(null);
  const manage = can('roles:manage');
  const remove = useMutation({
    mutationFn: (id: string) => apiFetch(`/roles/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleting(null);
      toast.success('Role deleted');
      void queryClient.invalidateQueries({ queryKey: TEAM_KEYS.roles });
    },
  });
  if (roles.isPending) return <SkeletonRows rows={6} />;
  if (roles.isError) return <ErrorState error={roles.error} onRetry={() => roles.refetch()} />;
  const system = roles.data.filter((r) => r.isSystem);
  const custom = roles.data.filter((r) => !r.isSystem);
  const open = (r: RoleView | null) => {
    setEditing(r);
    setSheetOpen(true);
  };
  const inUse = remove.error instanceof ApiError && remove.error.code === 'ROLE_IN_USE';
  return (
    <>
      <Section
        id="custom-roles"
        title="Custom roles"
        description="Exactly the permissions your team needs, for example a support lead who can also export contacts."
        actions={manage ? <Button variant="primary" onClick={() => open(null)}><Plus /> New role</Button> : null}
      >
        {custom.length === 0 ? (
          <EmptyState
            title="No custom roles yet"
            body="The built in roles below cover most teams. Create a custom role when one of them gives too much or too little."
          />
        ) : (
          <RoleRows roles={custom} onEdit={manage ? open : undefined} onDelete={manage ? setDeleting : undefined} />
        )}
      </Section>
      <Section id="system-roles" title="Built in roles" description="Maintained by WhatsApp Communication Engine and read only.">
        <RoleRows roles={system} />
      </Section>
      <RoleSheet role={editing} open={sheetOpen} onOpenChange={setSheetOpen} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => {
          if (!o) {
            setDeleting(null);
            remove.reset();
          }
        }}
        title={`Delete ${deleting?.name ?? 'role'}?`}
        body={
          <>
            Members cannot be left without a role, so a role in use must be emptied first.
            {remove.error ? (
              <span role="alert" className="mt-2 block font-medium text-critical">
                {inUse ? 'Members still have this role. Give them another role on the Team page first.' : describeTeamError(remove.error)}
              </span>
            ) : null}
          </>
        }
        confirmLabel="Delete role"
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </>
  );
}
