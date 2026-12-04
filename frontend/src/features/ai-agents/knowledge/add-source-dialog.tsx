'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, X } from 'lucide-react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import { describeError } from '@/lib/api/client';
import { useSourceMutations } from '../api';

const MAX_UPLOAD = 10 * 1024 * 1024;
const TYPES = ['TEXT', 'MARKDOWN', 'FAQ', 'URL', 'PDF', 'DOCX'] as const;
const TYPE_LABELS: Record<(typeof TYPES)[number], string> = {
  TEXT: 'Plain text',
  MARKDOWN: 'Markdown',
  FAQ: 'Questions and answers',
  URL: 'Web page',
  PDF: 'PDF file',
  DOCX: 'Word file (.docx)',
};

// Mirrors backend knowledge-sources.dto.ts per type.
const schema = z
  .object({
    name: z.string().trim().min(1, 'Name the source').max(160, 'At most 160 characters'),
    type: z.enum(TYPES),
    content: z.string().max(500_000, 'At most 500000 characters'),
    url: z.string().trim(),
    faq: z.array(z.object({ question: z.string().trim().max(2000, 'At most 2000 characters'), answer: z.string().trim().max(10_000, 'At most 10000 characters') })),
    file: z.custom<FileList | undefined>(),
  })
  .superRefine((v, ctx) => {
    if ((v.type === 'TEXT' || v.type === 'MARKDOWN') && !v.content.trim()) ctx.addIssue({ code: 'custom', path: ['content'], message: 'Paste the text to learn from' });
    if (v.type === 'URL' && !/^https?:\/\/[^\s.]+\.\S+/i.test(v.url)) ctx.addIssue({ code: 'custom', path: ['url'], message: 'Enter a full public URL starting with https://' });
    if (v.type === 'FAQ') {
      const filled = v.faq.filter((f) => f.question || f.answer);
      if (filled.length === 0) ctx.addIssue({ code: 'custom', path: ['faq'], message: 'Add at least one question and answer' });
      v.faq.forEach((f, i) => {
        if ((f.question || f.answer) && !f.question) ctx.addIssue({ code: 'custom', path: ['faq', i, 'question'], message: 'Write the question' });
        if ((f.question || f.answer) && !f.answer) ctx.addIssue({ code: 'custom', path: ['faq', i, 'answer'], message: 'Write the answer' });
      });
    }
    if (v.type === 'PDF' || v.type === 'DOCX') {
      const file = v.file?.[0];
      if (!file) ctx.addIssue({ code: 'custom', path: ['file'], message: 'Choose a file' });
      else if (file.size > MAX_UPLOAD) ctx.addIssue({ code: 'custom', path: ['file'], message: 'Files are at most 10 MB' });
      else if (!file.name.toLowerCase().endsWith(v.type === 'PDF' ? '.pdf' : '.docx')) ctx.addIssue({ code: 'custom', path: ['file'], message: `Choose a .${v.type.toLowerCase()} file` });
    }
  });
type Values = z.infer<typeof schema>;

export function AddSourceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const m = useSourceMutations();
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', type: 'TEXT', content: '', url: '', faq: [{ question: '', answer: '' }], file: undefined },
  });
  const faq = useFieldArray({ control: form.control, name: 'faq' });
  const type = useWatch({ control: form.control, name: 'type' });
  const e = form.formState.errors;

  const submit = form.handleSubmit(async (v) => {
    try {
      if (v.type === 'PDF' || v.type === 'DOCX') {
        const data = new FormData();
        data.set('name', v.name);
        data.set('type', v.type);
        data.set('file', v.file![0]!);
        await m.upload.mutateAsync(data);
      } else {
        await m.create.mutateAsync({
          name: v.name,
          type: v.type,
          ...(v.type === 'URL' ? { url: v.url } : {}),
          ...(v.type === 'FAQ' ? { faq: v.faq.filter((f) => f.question && f.answer) } : {}),
          ...(v.type === 'TEXT' || v.type === 'MARKDOWN' ? { content: v.content } : {}),
        });
      }
      toast.success('Added. Indexing usually takes a few seconds.');
      form.reset();
      onOpenChange(false);
    } catch (error) {
      form.setError('root', { message: describeError(error) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add knowledge" description="Agents answer from what you add here and cite it." className="max-h-[85dvh] overflow-y-auto">
      <form onSubmit={submit} className="grid gap-3" noValidate>
        <Field label="Name" error={e.name?.message}>
          <Input {...form.register('name')} placeholder="Shipping and returns policy" />
        </Field>
        <Field label="Type">
          <Select {...form.register('type')}>
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
        </Field>
        {type === 'TEXT' || type === 'MARKDOWN' ? (
          <Field label="Content" error={e.content?.message}>
            <Textarea {...form.register('content')} className="min-h-40" />
          </Field>
        ) : null}
        {type === 'URL' ? (
          <Field label="Page URL" error={e.url?.message} hint="A public page. It is fetched once; reindex to refresh it.">
            <Input {...form.register('url')} placeholder="https://kesarnaturals.in/shipping" inputMode="url" />
          </Field>
        ) : null}
        {type === 'FAQ' ? (
          <fieldset className="grid gap-3">
            <legend className="text-sm font-medium">Questions and answers</legend>
            {faq.fields.map((f, i) => (
              <div key={f.id} className="grid gap-1.5 border-l-2 border-rule pl-3">
                <div className="flex items-start gap-1.5">
                  <Field label={`Question ${i + 1}`} error={e.faq?.[i]?.question?.message} className="flex-1">
                    <Input {...form.register(`faq.${i}.question`)} />
                  </Field>
                  <Button size="icon" variant="ghost" className="mt-6" aria-label={`Remove question ${i + 1}`} disabled={faq.fields.length === 1} onClick={() => faq.remove(i)}>
                    <X />
                  </Button>
                </div>
                <Field label={`Answer ${i + 1}`} error={e.faq?.[i]?.answer?.message}>
                  <Textarea {...form.register(`faq.${i}.answer`)} className="min-h-14" />
                </Field>
              </div>
            ))}
            {e.faq?.message ? <p role="alert" className="text-2xs font-medium text-critical">{e.faq.message}</p> : null}
            <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => faq.append({ question: '', answer: '' })} disabled={faq.fields.length >= 1000}>
              <Plus /> Add question
            </Button>
          </fieldset>
        ) : null}
        {type === 'PDF' || type === 'DOCX' ? (
          <Field label="File" error={e.file?.message as string | undefined} hint="Up to 10 MB.">
            <Input type="file" accept={type === 'PDF' ? 'application/pdf,.pdf' : '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document'} className="py-1" {...form.register('file')} />
          </Field>
        ) : null}
        {e.root ? (
          <p role="alert" className="text-sm font-medium text-critical">
            {e.root.message}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" variant="primary" loading={form.formState.isSubmitting}>
            Add source
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
