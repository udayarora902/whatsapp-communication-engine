'use client';

import { Trash2 } from 'lucide-react';
import { useFieldArray, useFormContext, type FieldError } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import { ButtonsEditor } from './buttons-editor';
import { emptyButton, LIMITS, type CardValues, type TemplateValues } from './model';

const CARD_BUTTONS = ['QUICK_REPLY', 'URL', 'PHONE_NUMBER'] as const;

export const emptyCard = (): CardValues => ({ format: 'IMAGE', mediaHandle: '', body: '', buttons: [emptyButton('QUICK_REPLY')] });

// Meta requires every card to share the first card's media type and button layout, so new cards
// copy card 1's structure with empty text.
export function CarouselEditor() {
  const { control, register, formState, getFieldState, getValues } = useFormContext<TemplateValues>();
  const { fields, append, remove } = useFieldArray({ control, name: 'cards' });
  const listState = getFieldState('cards', formState).error as (FieldError & { root?: FieldError }) | undefined;
  const listError = listState?.message ?? listState?.root?.message;

  const addCard = () => {
    const first = getValues('cards.0');
    append(first ? { ...emptyCard(), format: first.format, buttons: first.buttons.map((b) => emptyButton(b.type)) } : emptyCard());
  };

  return (
    <div className="grid gap-4">
      {fields.map((field, i) => {
        const err = (getFieldState(`cards.${i}`, formState).error ?? {}) as Partial<Record<'mediaHandle' | 'body', FieldError>>;
        return (
          <fieldset key={field.id} className="grid gap-3 border-l-2 border-rule-strong pl-4">
            <div className="flex items-center justify-between">
              <legend className="run-in">Card {i + 1}</legend>
              <Button variant="ghost" size="icon" aria-label={`Remove card ${i + 1}`} onClick={() => remove(i)}>
                <Trash2 />
              </Button>
            </div>
            <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
              <Field label="Media">
                <Select {...register(`cards.${i}.format`)}>
                  <option value="IMAGE">Image</option>
                  <option value="VIDEO">Video</option>
                </Select>
              </Field>
              <Field label="Sample media URL" error={err.mediaHandle?.message}>
                <Input type="url" {...register(`cards.${i}.mediaHandle`)} placeholder="https://cdn.example.com/kurta.jpg" />
              </Field>
            </div>
            <Field label="Card text" hint={`At most ${LIMITS.cardBody} characters`} error={err.body?.message}>
              <Textarea rows={2} {...register(`cards.${i}.body`)} />
            </Field>
            <ButtonsEditor name={`cards.${i}.buttons`} allowed={CARD_BUTTONS} max={LIMITS.cardButtons} />
          </fieldset>
        );
      })}
      {listError ? <p role="alert" className="text-2xs font-medium text-critical">{listError}</p> : null}
      {fields.length < LIMITS.cards ? (
        <div>
          <Button size="sm" onClick={addCard}>Add card</Button>
        </div>
      ) : null}
    </div>
  );
}
