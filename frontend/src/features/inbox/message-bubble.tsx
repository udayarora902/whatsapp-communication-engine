import { AlertCircle, Check, CheckCheck, Clock } from 'lucide-react';
import { cn } from '@/lib/utils';
import { bubbleTime, failureReason } from './format';
import { MessageContent } from './message-content';
import type { Message, Note } from './types';

function Ticks({ message }: { message: Message }) {
  const s = message.status;
  if (s === 'FAILED') {
    return (
      <span className="inline-flex items-center gap-1 text-critical">
        <AlertCircle className="size-3.5" aria-hidden />
        <span>Failed</span>
      </span>
    );
  }
  const [Icon, label, tone] =
    s === 'READ'
      ? [CheckCheck, 'Read', 'text-spot']
      : s === 'DELIVERED'
        ? [CheckCheck, 'Delivered', 'text-ink-muted']
        : s === 'SENT'
          ? [Check, 'Sent', 'text-ink-muted']
          : [Clock, 'Sending', 'text-ink-muted'];
  return (
    <span className={cn('inline-flex items-center', tone)} title={label} data-status={s}>
      <Icon className="size-3.5" aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

const SENDER_LABELS: Record<string, string> = { AI_AGENT: 'AI agent', AUTOMATION: 'Automation', SYSTEM: 'Automation', API_KEY: 'API', CAMPAIGN: 'Campaign' };

export function MessageBubble({ message }: { message: Message }) {
  const outbound = message.direction === 'OUTBOUND';
  const failed = message.status === 'FAILED';
  const sender = outbound ? SENDER_LABELS[message.senderType] : undefined;
  return (
    <li className={cn('flex', outbound ? 'justify-end' : 'justify-start')} data-message-id={message.id} data-direction={message.direction}>
      <div className={cn('grid max-w-[min(34rem,85%)] gap-1', outbound ? 'justify-items-end' : 'justify-items-start')}>
        {sender ? <span className="label-caps">{sender}</span> : null}
        <div
          className={cn(
            'min-w-16 rounded-panel px-3 py-2 text-base text-ink',
            outbound ? 'rounded-br-sm bg-paper-sunk' : 'rounded-bl-sm border border-rule bg-sheet',
            failed && 'ring-1 ring-critical/60',
            message.status === 'PENDING' && 'opacity-70',
          )}
        >
          <MessageContent message={message} />
        </div>
        <span className="flex items-center gap-1.5 text-2xs tabular-nums text-ink-muted">
          <time dateTime={message.createdAt}>{bubbleTime(message.createdAt)}</time>
          {outbound ? <Ticks message={message} /> : null}
        </span>
        {failed ? (
          <p className="text-right text-2xs text-critical" role="note">
            {failureReason(message.errorCode)}
            {message.errorMessage ? (
              <span className="block text-ink-muted">WhatsApp says: {message.errorMessage}</span>
            ) : null}
          </p>
        ) : null}
      </div>
    </li>
  );
}

// Internal notes sit in the same timeline but never look like something the customer saw.
export function NoteItem({ note }: { note: Note }) {
  return (
    <li className="flex justify-center" data-note-id={note.id}>
      <div className="w-full max-w-[min(36rem,92%)] border-l-2 border-warning bg-warning-tint/70 px-3 py-2">
        <p className="mb-0.5 flex items-baseline justify-between gap-2">
          <span className="label-caps text-[oklch(0.45_0.11_65)]">Internal note{note.author ? ` from ${note.author.fullName}` : ''}</span>
          <time dateTime={note.createdAt} className="text-2xs tabular-nums text-ink-muted">{bubbleTime(note.createdAt)}</time>
        </p>
        <p className="whitespace-pre-wrap text-sm text-ink [overflow-wrap:anywhere]">{note.body}</p>
      </div>
    </li>
  );
}
