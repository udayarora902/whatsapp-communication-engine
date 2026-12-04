'use client';

import { useMutation } from '@tanstack/react-query';
import { useFormContext } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import type { Template } from '../types';
import type { Values } from './form-model';
import { Step } from './step';

const ACCEPT: Record<string, string> = {
  IMAGE: 'image/jpeg,image/png',
  VIDEO: 'video/mp4,video/3gpp',
  DOCUMENT: 'application/pdf',
};

// Templates with a media header need a file for every send; text headers need nothing here.
export function MediaSection({ template }: { template: Template | undefined }) {
  const { can } = useAuth();
  const { watch, setValue } = useFormContext<Values>();
  const mediaKey = watch('mediaKey');
  const header = template?.components?.find((c) => c.type?.toUpperCase() === 'HEADER');
  const format = header?.format?.toUpperCase();
  const needsMedia = !!format && format in ACCEPT;

  const upload = useMutation({
    mutationFn: (file: File) => {
      const body = new FormData();
      body.append('file', file);
      return apiFetch<{ storageKey: string }>('/media', { method: 'POST', body });
    },
    onSuccess: (res) => setValue('mediaKey', res.storageKey, { shouldDirty: true }),
  });

  return (
    <Step n={4} title="Media">
      {!template ? (
        <p className="text-sm text-ink-soft">Choose a template first. Media is only needed when its header is an image, video or document.</p>
      ) : !needsMedia ? (
        <p className="text-sm text-ink-soft">This template has no media header.</p>
      ) : !can('messages:send') ? (
        <p className="text-sm text-ink-soft">Uploading media needs the permission to send messages. Ask an admin.</p>
      ) : (
        <div className="grid gap-2">
          <Field
            label={`Header ${format?.toLowerCase()}`}
            error={upload.isError ? describeError(upload.error) : undefined}
            hint={mediaKey ? `Attached: ${mediaKey.split('/').pop()}` : 'Required before the campaign can send.'}
          >
            <Input
              type="file"
              accept={ACCEPT[format ?? '']}
              className="h-auto py-1.5"
              disabled={upload.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload.mutate(file);
              }}
            />
          </Field>
          {mediaKey ? (
            <div>
              <Button size="sm" variant="ghost" onClick={() => setValue('mediaKey', '', { shouldDirty: true })}>
                Remove file
              </Button>
            </div>
          ) : null}
          {upload.isPending ? <p className="text-sm text-ink-soft">Uploading</p> : null}
        </div>
      )}
    </Step>
  );
}
