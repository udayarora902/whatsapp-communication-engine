'use client';

import { Copy, ExternalLink, FileText, Image as ImageIcon, LayoutList, Phone, Reply, ShoppingBag, Video } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import type { ButtonType, ButtonValues, TemplateValues } from './model';
import { fillSamples } from './model';

const BUTTON_ICON: Record<ButtonType, typeof Reply> = {
  QUICK_REPLY: Reply, URL: ExternalLink, PHONE_NUMBER: Phone, COPY_CODE: Copy, FLOW: LayoutList, CATALOG: ShoppingBag,
};

// WhatsApp markup subset: *bold*, _italic_, ~strike~. Anything else renders as typed text.
function formatted(text: string): ReactNode {
  const parts = text.split(/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g);
  return parts.map((part, i) => {
    const inner = part.slice(1, -1);
    if (/^\*[^*]+\*$/.test(part)) return <strong key={i}>{inner}</strong>;
    if (/^_[^_]+_$/.test(part)) return <em key={i}>{inner}</em>;
    if (/^~[^~]+~$/.test(part)) return <s key={i}>{inner}</s>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

function MediaBlock({ format, url }: { format: string; url: string }) {
  const Icon = format === 'VIDEO' ? Video : format === 'DOCUMENT' ? FileText : ImageIcon;
  if (format === 'IMAGE' && /^https:\/\/\S+$/.test(url)) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="Header sample" className="aspect-[1.91/1] w-full rounded-sm bg-paper-sunk object-cover" />;
  }
  return (
    <div className="grid aspect-[1.91/1] w-full place-items-center rounded-sm bg-paper-sunk text-ink-muted">
      <Icon className="size-6" aria-hidden />
      <span className="sr-only">{format.toLowerCase()} header</span>
    </div>
  );
}

function ButtonRows({ buttons }: { buttons: ButtonValues[] }) {
  if (buttons.length === 0) return null;
  return (
    <ul className="divide-y divide-rule border-t border-rule">
      {buttons.map((b, i) => {
        const Icon = BUTTON_ICON[b.type];
        return (
          <li key={i} className="flex items-center justify-center gap-1.5 py-2 text-sm font-medium text-spot">
            <Icon className="size-3.5" aria-hidden />
            {b.type === 'COPY_CODE' ? 'Copy offer code' : b.text || <span className="text-ink-muted">Button text</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function TemplatePreview({ values }: { values: TemplateValues }) {
  const body = fillSamples(values.body, values.samples);
  const header = fillSamples(values.headerText, [values.headerSample]);
  return (
    <figure className="grid gap-2" aria-label="Message preview">
      <figcaption className="label-caps">Preview</figcaption>
      <div className="grid gap-2 bg-paper-sunk p-4">
        <div className="max-w-sm overflow-hidden rounded-panel border border-rule bg-sheet">
          <div className="grid gap-2 p-2.5">
            {!values.carousel && values.headerType === 'TEXT' && header ? <p className="font-semibold">{header}</p> : null}
            {!values.carousel && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(values.headerType) ? <MediaBlock format={values.headerType} url={values.headerMedia} /> : null}
            <p className="whitespace-pre-wrap break-words text-sm">{body ? formatted(body) : <span className="text-ink-muted">Message body</span>}</p>
            {!values.carousel && values.footer ? <p className="text-2xs text-ink-muted">{values.footer}</p> : null}
          </div>
          {!values.carousel ? <ButtonRows buttons={values.buttons} /> : null}
        </div>
        {values.carousel && values.cards.length > 0 ? (
          <ul className="flex max-w-full gap-2 overflow-x-auto pb-1" aria-label="Carousel cards">
            {values.cards.map((c, i) => (
              <li key={i} className="w-52 shrink-0 overflow-hidden rounded-panel border border-rule bg-sheet">
                <div className="grid gap-2 p-2">
                  <MediaBlock format={c.format} url={c.mediaHandle} />
                  <p className="whitespace-pre-wrap break-words text-sm">{c.body ? formatted(c.body) : <span className="text-ink-muted">Card text</span>}</p>
                </div>
                <ButtonRows buttons={c.buttons} />
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </figure>
  );
}
