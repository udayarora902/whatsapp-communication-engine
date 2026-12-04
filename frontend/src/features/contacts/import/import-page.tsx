'use client';

import { useMutation } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatNumber } from '@/lib/utils';
import { useAttributeDefinitions } from '../api';
import { Forbidden, SectionHead } from '../shared';
import { OPT_IN_LABELS, OPT_IN_STATUSES, type ContactImport } from '../types';
import { ColumnMapper, CUSTOM, customKey } from './column-mapper';
import { guessTarget, readPreview, type CsvPreview } from './csv-preview';
import { ImportProgress, RecentImports } from './import-progress';

const MAX_BYTES = 20 * 1024 * 1024;

export function ImportPage() {
  const { can } = useAuth();
  const definitions = useAttributeDefinitions();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [mapping, setMapping] = useState<string[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [tags, setTags] = useState('');
  const [optIn, setOptIn] = useState('');
  const [updateExisting, setUpdateExisting] = useState(false);
  const [country, setCountry] = useState('IN');
  const [importId, setImportId] = useState<string | null>(null);

  const targets = mapping.map((t, i) => (t === CUSTOM ? `attr.${customKey(preview?.headers[i] || `column_${i + 1}`)}` : t)).filter(Boolean);
  const duplicates = new Set(targets.filter((t, i) => targets.indexOf(t) !== i));
  const headerSet = new Set(preview?.headers ?? []);
  const problems = [
    !targets.includes('phone') ? 'Choose the column that holds phone numbers.' : null,
    duplicates.size > 0 ? 'Two columns go to the same field. Skip one of them.' : null,
    preview && headerSet.size !== preview.headers.length ? 'Two columns share a header name. Rename one in the file.' : null,
    !/^[A-Z]{2}$/.test(country) ? 'Default country must be two letters, such as IN.' : null,
  ].filter((p): p is string => p !== null);

  const submit = useMutation({
    mutationFn: async () => {
      if (!file || !preview) throw new Error('Choose a file first');
      const columns: Record<string, string> = {};
      preview.headers.forEach((h, i) => {
        const t = mapping[i];
        if (t) columns[h] = t === CUSTOM ? `attr.${customKey(h || `column_${i + 1}`)}` : t;
      });
      const tagNames = tags.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 20);
      const body = new FormData();
      body.append('file', file);
      body.append(
        'mapping',
        JSON.stringify({
          columns,
          defaultCountry: country,
          delimiter: preview.delimiter,
          updateExisting,
          ...(tagNames.length > 0 ? { tagNames } : {}),
          ...(optIn ? { optInStatus: optIn } : {}),
        }),
      );
      return apiFetch<ContactImport>('/contacts/imports', { method: 'POST', body });
    },
    onSuccess: (record) => setImportId(record.id),
  });

  const pick = async (next: File | undefined) => {
    setFileError(null);
    setPreview(null);
    setFile(null);
    submit.reset();
    if (!next) return;
    if (!/\.csv$/i.test(next.name) && next.type !== 'text/csv') return setFileError('Choose a .csv file. Export it from your spreadsheet as CSV first.');
    if (next.size > MAX_BYTES) return setFileError('This file is over 20 MB. Split it into smaller files.');
    if (next.size === 0) return setFileError('This file is empty.');
    const parsed = await readPreview(next).catch(() => null);
    if (!parsed || parsed.headers.length === 0) return setFileError('This file could not be read as CSV.');
    const keys = (definitions.data ?? []).map((d) => d.key);
    setFile(next);
    setPreview(parsed);
    setMapping(parsed.headers.map((h) => guessTarget(h, keys)));
  };

  const restart = () => {
    setImportId(null);
    setFile(null);
    setPreview(null);
    submit.reset();
  };

  if (!can('contacts:import')) return <Forbidden what="contact imports" />;

  return (
    <div className="mx-auto grid max-w-5xl gap-8 px-4 py-5 lg:px-6">
      <header className="grid gap-2">
        <Link href="/contacts" className="inline-flex w-fit items-center gap-1 text-sm text-ink-soft hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden /> Contacts
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Import contacts</h1>
        <p className="max-w-[65ch] text-sm text-ink-soft">
          Upload a CSV with one contact per row and a header row. Only import people who agreed to hear from you on WhatsApp.
        </p>
      </header>

      {importId ? (
        <ImportProgress importId={importId} onRestart={restart} />
      ) : (
        <>
          <section aria-labelledby="file-head" className="grid gap-3">
            <SectionHead id="file-head" title="1. File" />
            <Field label="CSV file" error={fileError ?? undefined} hint={file ? `${file.name}, ${formatNumber(Math.ceil(file.size / 1024))} KB` : 'Up to 20 MB.'}>
              <Input type="file" accept=".csv,text/csv" className="h-auto py-1.5" onChange={(e) => void pick(e.target.files?.[0])} />
            </Field>
          </section>

          {preview ? (
            <>
              <section aria-labelledby="map-head" className="grid gap-3">
                <SectionHead id="map-head" title="2. Match columns" />
                <ColumnMapper
                  preview={preview}
                  mapping={mapping}
                  definitions={definitions.data ?? []}
                  duplicates={duplicates}
                  onChange={(i, t) => setMapping((m) => m.map((v, j) => (j === i ? t : v)))}
                />
              </section>
              <section aria-labelledby="opts-head" className="grid gap-3">
                <SectionHead id="opts-head" title="3. Options" />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Tag every imported contact" hint="Comma separated. New tags are created.">
                    <Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="diwali-2026, retail" maxLength={600} />
                  </Field>
                  <Field label="Consent for imported contacts">
                    <Select value={optIn} onChange={(e) => setOptIn(e.target.value)}>
                      <option value="">Leave as is</option>
                      {OPT_IN_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {OPT_IN_LABELS[s]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Default country" hint="Used for numbers without a country code.">
                    <Input value={country} maxLength={2} onChange={(e) => setCountry(e.target.value.toUpperCase())} />
                  </Field>
                  <label className="flex items-center gap-3 self-end py-1.5 text-sm">
                    <Switch checked={updateExisting} onCheckedChange={setUpdateExisting} aria-label="Update contacts that already exist" />
                    Update contacts whose phone already exists
                  </label>
                </div>
              </section>
              <div className="grid gap-2 border-t border-rule pt-4">
                {problems.length > 0 ? (
                  <ul className="grid gap-1 text-sm text-critical" aria-live="polite">
                    {problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                ) : null}
                {submit.isError ? (
                  <p role="alert" className="text-sm text-critical">
                    {describeError(submit.error)}
                  </p>
                ) : null}
                <div>
                  <Button variant="primary" size="lg" disabled={problems.length > 0} loading={submit.isPending} onClick={() => submit.mutate()}>
                    Start import
                  </Button>
                </div>
              </div>
            </>
          ) : null}
          <RecentImports />
        </>
      )}
    </div>
  );
}
