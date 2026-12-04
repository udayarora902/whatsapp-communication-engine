'use client';

import { MoreHorizontal } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { ApiError, describeError } from '@/lib/api/client';
import { useWorkflowMutations, validateDefinition } from '../api';
import type { ValidationResult, WorkflowDetail } from '../types';
import type { Builder } from './use-builder';

// Save, validate and lifecycle actions. Save validates first because the API refuses invalid
// definitions; the session draft keeps unfinished work until it validates.
export function BuilderActions({ workflow, builder, canWrite }: { workflow: WorkflowDetail; builder: Builder; canWrite: boolean }) {
  const router = useRouter();
  const m = useWorkflowMutations(workflow.id);
  const [checking, setChecking] = useState(false);
  const [confirm, setConfirm] = useState<'publish' | 'archive' | null>(null);
  const latest = workflow.versions[0];
  const archived = workflow.status === 'ARCHIVED';
  const unpublished = !!latest && latest.id !== workflow.activeVersionId;

  const runValidation = async (): Promise<ValidationResult | null> => {
    setChecking(true);
    try {
      const result = await validateDefinition(builder.definition);
      builder.applyIssues(result);
      return result;
    } catch (error) {
      toast.error(describeError(error));
      return null;
    } finally {
      setChecking(false);
    }
  };

  const validate = async () => {
    const r = await runValidation();
    if (!r) return;
    if (r.valid) toast.success(r.warnings.length ? `Valid, with ${r.warnings.length} warning${r.warnings.length > 1 ? 's' : ''}` : 'Everything checks out');
    else toast.error(`${r.errors.length} problem${r.errors.length > 1 ? 's' : ''} to fix. Steps that need you are boxed.`);
  };

  // Returns the id of the version that matches the canvas, saving one when there are changes.
  const save = async (): Promise<string | null> => {
    if (!builder.dirty && latest) return latest.id;
    const r = await runValidation();
    if (!r) return null;
    if (!r.valid) {
      toast.error('Fix the boxed steps before saving. Your changes are kept in this tab meanwhile.');
      return null;
    }
    try {
      const definition = builder.definition;
      const version = await m.saveVersion.mutateAsync(definition);
      builder.markSaved(definition);
      toast.success(`Saved version ${version.version}`);
      return version.id;
    } catch (error) {
      const details = error instanceof ApiError ? (error.details as Partial<ValidationResult> | undefined) : undefined;
      if (details?.errors) builder.applyIssues({ errors: details.errors, warnings: details.warnings ?? [] });
      toast.error(describeError(error));
      return null;
    }
  };

  const publish = async () => {
    const versionId = await save();
    if (!versionId) return setConfirm(null);
    try {
      await m.publish.mutateAsync(versionId);
      toast.success('Published. New runs use this version now.');
    } catch (error) {
      toast.error(describeError(error));
    }
    setConfirm(null);
  };

  const simple = async (mutation: { mutateAsync: () => Promise<WorkflowDetail> }, message: string) => {
    try {
      const result = await mutation.mutateAsync();
      toast.success(message);
      return result;
    } catch (error) {
      toast.error(describeError(error));
      return null;
    }
  };

  const busy = checking || m.saveVersion.isPending || m.publish.isPending;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button onClick={validate} loading={checking && !m.saveVersion.isPending} disabled={busy}>
        Validate
      </Button>
      {canWrite && !archived ? (
        <>
          <Button onClick={() => void save()} loading={m.saveVersion.isPending} disabled={busy || (!builder.dirty && !!latest)}>
            {builder.dirty ? 'Save draft' : 'Saved'}
          </Button>
          <Button variant="primary" onClick={() => setConfirm('publish')} disabled={busy || (!builder.dirty && !unpublished)}>
            Publish
          </Button>
          <Menu>
            <MenuTrigger asChild>
              <Button size="icon" variant="ghost" aria-label="More actions">
                <MoreHorizontal />
              </Button>
            </MenuTrigger>
            <MenuContent align="end">
              {workflow.status === 'ACTIVE' ? <MenuItem onSelect={() => void simple(m.pause, 'Paused. New events will not start runs.')}>Pause</MenuItem> : null}
              {workflow.status === 'PAUSED' ? <MenuItem onSelect={() => void simple(m.resume, 'Resumed')}>Resume</MenuItem> : null}
              <MenuItem
                onSelect={async () => {
                  const copy = await simple(m.duplicate, 'Duplicated as a draft');
                  if (copy) router.push(`/automations/${copy.id}`);
                }}
              >
                Duplicate
              </MenuItem>
              <MenuItem className="text-critical" onSelect={() => setConfirm('archive')}>
                Archive
              </MenuItem>
            </MenuContent>
          </Menu>
        </>
      ) : null}
      <Dialog
        open={confirm === 'publish'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Publish this automation?"
        description={
          workflow.activeVersionId
            ? 'New runs start on this version right away. Runs already in progress finish on the version they started with.'
            : 'It goes live now: every matching event starts a run and messages are sent to real customers.'
        }
        footer={
          <>
            <Button onClick={() => setConfirm(null)}>Not yet</Button>
            <Button variant="primary" onClick={() => void publish()} loading={busy}>
              {builder.dirty ? 'Save and publish' : 'Publish'}
            </Button>
          </>
        }
      />
      <ConfirmDialog
        open={confirm === 'archive'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Archive this automation?"
        body="It stops starting new runs and can no longer be edited or published. Its history stays."
        confirmLabel="Archive"
        pending={m.archive.isPending}
        onConfirm={async () => {
          await simple(m.archive, 'Archived');
          setConfirm(null);
        }}
      />
    </div>
  );
}
