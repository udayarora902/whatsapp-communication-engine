import { FileText, MapPin, UserRound } from 'lucide-react';
import { typeLabel } from './format';
import type { Message } from './types';

type Json = Record<string, unknown>;

function obj(value: unknown): Json | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function Text({ children }: { children: string }) {
  return <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{children}</p>;
}

function Chips({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="mt-1.5 grid gap-1">
      {items.map((t, i) => (
        <li key={`${t}-${i}`} className="rounded-control border border-rule-strong bg-sheet px-2 py-1 text-center text-sm font-medium text-spot">
          {t}
        </li>
      ))}
    </ul>
  );
}

function MissingMedia({ message }: { message: Message }) {
  const pending = obj(message.payload)?.mediaStatus === 'pending';
  return (
    <p className="text-sm italic text-ink-muted">
      {typeLabel(message.type)} {pending ? 'is still downloading' : 'is not available'}
    </p>
  );
}

function Media({ message }: { message: Message }) {
  const url = message.mediaUrl;
  const media = obj(obj(message.payload)?.media);
  const filename = str(media?.filename) ?? 'Download file';
  if (!url) return <MissingMedia message={message} />;
  switch (message.type) {
    case 'IMAGE':
    case 'STICKER':
      return (
        <a href={url} target="_blank" rel="noreferrer noopener" className="block">
          {/* Signed, short lived urls from our own API; next/image would cache them past expiry. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={message.body ?? 'Image from the conversation'} className={message.type === 'STICKER' ? 'size-28' : 'max-h-72 max-w-full rounded-control'} loading="lazy" />
        </a>
      );
    case 'VIDEO':
      return <video src={url} controls preload="metadata" className="max-h-72 max-w-full rounded-control" />;
    case 'AUDIO':
      return <audio src={url} controls preload="none" className="w-60 max-w-full" />;
    default:
      return (
        <a href={url} target="_blank" rel="noreferrer noopener" className="flex items-center gap-2 text-sm font-medium text-spot underline">
          <FileText className="size-4 shrink-0" aria-hidden />
          <span className="[overflow-wrap:anywhere]">{filename}</span>
        </a>
      );
  }
}

function Interactive({ message }: { message: Message }) {
  const payload = obj(message.payload);
  const rich = obj(payload?.rich);
  if (rich) {
    const body = str(rich.body) ?? message.body ?? '';
    const buttons = Array.isArray(rich.buttons) ? rich.buttons.map((b) => str(obj(b)?.title)).filter((t): t is string => Boolean(t)) : [];
    const listButton = str(rich.buttonText) ?? str(rich.button);
    return (
      <div>
        {body ? <Text>{body}</Text> : null}
        <Chips items={listButton ? [listButton] : buttons} />
      </div>
    );
  }
  // Inbound replies to buttons and lists carry the title the customer tapped.
  const reply = obj(payload?.interactive);
  const picked = obj(reply?.button_reply) ?? obj(reply?.list_reply) ?? reply;
  const title = str(picked?.title) ?? message.body;
  return (
    <p>
      <span className="label-caps mr-1.5">Tapped</span>
      <span className="font-medium">{title ?? 'a reply option'}</span>
    </p>
  );
}

function Location({ message }: { message: Message }) {
  const loc = obj(obj(message.payload)?.location);
  const lat = Number(loc?.latitude);
  const lng = Number(loc?.longitude);
  const label = [str(loc?.name), str(loc?.address)].filter(Boolean).join(', ') || 'Shared location';
  return (
    <p className="flex items-start gap-1.5">
      <MapPin className="mt-0.5 size-4 shrink-0 text-ink-muted" aria-hidden />
      {Number.isFinite(lat) && Number.isFinite(lng) ? (
        <a className="text-spot underline [overflow-wrap:anywhere]" target="_blank" rel="noreferrer noopener" href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`}>
          {label}
        </a>
      ) : (
        <span>{label}</span>
      )}
    </p>
  );
}

// Every message type renders as something a person can read, even when simplified.
export function MessageContent({ message }: { message: Message }) {
  const payload = obj(message.payload);
  switch (message.type) {
    case 'TEXT':
      return <Text>{message.body ?? ''}</Text>;
    case 'IMAGE':
    case 'VIDEO':
    case 'AUDIO':
    case 'DOCUMENT':
    case 'STICKER':
      return (
        <div className="grid gap-1.5">
          <Media message={message} />
          {message.body && message.type !== 'DOCUMENT' ? <Text>{message.body}</Text> : null}
        </div>
      );
    case 'TEMPLATE': {
      const name = str(obj(payload?.template)?.name);
      return (
        <div className="grid gap-1">
          <span className="label-caps">Template{name ? ` ${name}` : ''}</span>
          {message.body ? <Text>{message.body}</Text> : null}
        </div>
      );
    }
    case 'INTERACTIVE':
      return <Interactive message={message} />;
    case 'LOCATION':
      return <Location message={message} />;
    case 'CONTACTS':
      return (
        <p className="flex items-center gap-1.5">
          <UserRound className="size-4 text-ink-muted" aria-hidden />
          {message.body ?? 'Contact card'}
        </p>
      );
    case 'REACTION':
      return <p className="text-ink-soft">Reacted {message.body ?? ''}</p>;
    default:
      return message.body ? <Text>{message.body}</Text> : <p className="italic text-ink-muted">{typeLabel(message.type)} not shown here</p>;
  }
}
