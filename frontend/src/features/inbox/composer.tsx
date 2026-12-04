'use client';

import { useQuery } from '@tanstack/react-query';
import { Paperclip, Send, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/utils';
import { fetchSavedReplies, renderSavedReply, uploadMedia, type ReplyBody } from './api';
import { serviceWindowOpen } from './format';
import { SavedReplyPicker, filterSavedReplies, slashQuery } from './saved-reply-picker';
import { TemplateComposer } from './template-composer';
import type { ConversationDetail, SavedReply } from './types';
import { isWindowClosed, useAddNote, useSendReply } from './use-send';

interface Attachment {
  name: string;
  status: 'uploading' | 'ready' | 'error';
  storageKey?: string;
  mimeType?: string;
  error?: string;
}

function mediaType(mime: string): ReplyBody['type'] {
  if (mime.startsWith('image/')) return 'IMAGE';
  if (mime.startsWith('video/')) return 'VIDEO';
  if (mime.startsWith('audio/')) return 'AUDIO';
  return 'DOCUMENT';
}

export function Composer({ conversation, emitTyping }: { conversation: ConversationDetail; emitTyping: (id: string, typing: boolean) => void }) {
  const { can } = useAuth();
  const id = conversation.id;
  const pickerId = useId();
  const [mode, setMode] = useState<'reply' | 'note'>('reply');
  const [draft, setDraft] = useState('');
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [closedFor, setClosedFor] = useState<string | null | undefined>(undefined);
  const [mountedAt] = useState(() => Date.now());
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const send = useSendReply(id);
  const note = useAddNote(id);
  const fileInput = useRef<HTMLInputElement>(null);
  const typingTimer = useRef<number | undefined>(undefined);

  const slash = mode === 'reply' ? slashQuery(draft) : null;
  const saved = useQuery({ queryKey: ['inbox', 'saved-replies'], queryFn: fetchSavedReplies, enabled: slash !== null, staleTime: 120_000 });
  const matches = slash === null ? [] : filterSavedReplies(saved.data ?? [], slash);
  const pickerOpen = slash !== null;

  // Closed when the last customer message is over 24 hours old, or when the server said so for the
  // current lastInboundAt; a new customer message reopens it.
  const windowClosed = closedFor === conversation.lastInboundAt || !serviceWindowOpen(conversation.lastInboundAt, mountedAt);

  const stopTyping = () => {
    if (typingTimer.current === undefined) return;
    window.clearTimeout(typingTimer.current);
    typingTimer.current = undefined;
    emitTyping(id, false);
  };
  useEffect(
    () => () => {
      if (typingTimer.current !== undefined) {
        window.clearTimeout(typingTimer.current);
        emitTyping(id, false);
      }
    },
    [id, emitTyping],
  );

  const onChange = (value: string) => {
    setDraft(value);
    setActive(0);
    setError(null);
    if (mode !== 'reply') return;
    if (typingTimer.current === undefined) emitTyping(id, true);
    window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(stopTyping, 3_000);
  };

  const pick = async (reply: SavedReply) => {
    try {
      const { rendered } = await renderSavedReply(reply.id, id);
      setDraft(rendered);
    } catch (e) {
      setDraft(reply.body);
      toast.error(`Variables were not filled in: ${describeError(e)}`);
    }
  };

  const busy = send.isPending || note.isPending || attachment?.status === 'uploading';

  const submit = () => {
    const text = draft.trim();
    if (busy) return;
    if (mode === 'note') {
      if (!text) return;
      note.mutate(text, { onSuccess: () => setDraft(''), onError: (e) => setError(describeError(e)) });
      return;
    }
    if (!text && attachment?.status !== 'ready') return;
    if (text.length > 4096) {
      setError('Replies are limited to 4096 characters.');
      return;
    }
    stopTyping();
    const body: ReplyBody =
      attachment?.status === 'ready' && attachment.storageKey && attachment.mimeType
        ? {
            type: mediaType(attachment.mimeType),
            media: { storageKey: attachment.storageKey, mimeType: attachment.mimeType, filename: attachment.name, caption: text || undefined },
            idempotencyKey: crypto.randomUUID(),
          }
        : { type: 'TEXT', text, idempotencyKey: crypto.randomUUID() };
    const previous = { draft, attachment };
    setDraft('');
    setAttachment(null);
    send.mutate(body, {
      onError: (e) => {
        // Roll back: the bubble is gone, so the draft comes back for another try.
        setDraft((d) => d || previous.draft);
        setAttachment((a) => a ?? previous.attachment);
        if (isWindowClosed(e)) setClosedFor(conversation.lastInboundAt);
        else setError(describeError(e));
      },
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (pickerOpen && matches.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = matches[Math.min(active, matches.length - 1)];
        if (chosen) void pick(chosen);
        return;
      }
    }
    if (pickerOpen && e.key === 'Escape') {
      e.preventDefault();
      setDraft('');
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setAttachment({ name: file.name, status: 'uploading' });
    try {
      const uploaded = await uploadMedia(file);
      setAttachment({ name: file.name, status: 'ready', storageKey: uploaded.storageKey, mimeType: uploaded.mimeType });
    } catch (e) {
      setAttachment({ name: file.name, status: 'error', error: describeError(e) });
    }
  };

  if (!can('inbox:write')) {
    return <p className="border-t border-rule px-4 py-3 text-sm text-ink-soft">You can read this conversation but not reply. Ask an admin for inbox write access.</p>;
  }

  return (
    <div className="border-t border-rule bg-sheet px-3 pb-3 pt-2 sm:px-4">
      <div className="mb-2 flex gap-1" role="tablist" aria-label="Composer mode">
        {(['reply', 'note'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => { setMode(m); setError(null); }}
            className={cn('rounded-control px-2.5 py-1 text-sm font-medium', mode === m ? (m === 'note' ? 'bg-warning-tint text-ink' : 'bg-spot-tint text-spot-strong') : 'text-ink-muted hover:text-ink')}
          >
            {m === 'reply' ? 'Reply' : 'Internal note'}
          </button>
        ))}
      </div>
      {mode === 'reply' && windowClosed ? (
        <TemplateComposer conversationId={id} channelId={conversation.channelId} lastInboundAt={conversation.lastInboundAt} />
      ) : (
        <form className="relative grid gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          {pickerOpen ? <SavedReplyPicker id={pickerId} replies={matches} active={active} loading={saved.isPending} error={saved.isError} onPick={(r) => void pick(r)} /> : null}
          <Textarea
            value={draft}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            onBlur={stopTyping}
            rows={2}
            maxLength={mode === 'note' ? 4000 : 4096}
            aria-label={mode === 'note' ? 'Internal note' : 'Reply'}
            aria-expanded={pickerOpen}
            aria-controls={pickerOpen ? pickerId : undefined}
            aria-activedescendant={pickerOpen && matches.length ? `${pickerId}-${active}` : undefined}
            placeholder={mode === 'note' ? 'Only your team sees notes' : 'Write a reply. Type / for saved replies'}
            className={cn('max-h-48 min-h-16 resize-y', mode === 'note' && 'border-warning bg-warning-tint/40')}
          />
          {attachment ? (
            <p className={cn('flex items-center gap-2 text-sm', attachment.status === 'error' ? 'text-critical' : 'text-ink-soft')}>
              <Paperclip className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 truncate">{attachment.name}</span>
              <span className="shrink-0 text-2xs">{attachment.status === 'uploading' ? 'Uploading' : attachment.status === 'error' ? attachment.error : 'Ready'}</span>
              <Button size="icon" variant="ghost" className="size-6" aria-label="Remove attachment" onClick={() => setAttachment(null)}>
                <X />
              </Button>
            </p>
          ) : null}
          {error ? <p className="text-2xs font-medium text-critical" role="alert">{error}</p> : null}
          <div className="flex items-center justify-between gap-2">
            <span className="hidden text-2xs text-ink-muted sm:inline">Enter to send, Shift and Enter for a new line</span>
            <div className="ml-auto flex items-center gap-1.5">
              {mode === 'reply' && can('messages:send') ? (
                <>
                  <input ref={fileInput} type="file" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
                  <Button size="icon" variant="ghost" aria-label="Attach a file" onClick={() => fileInput.current?.click()} disabled={busy}>
                    <Paperclip />
                  </Button>
                </>
              ) : null}
              <Button type="submit" variant={mode === 'note' ? 'secondary' : 'primary'} loading={send.isPending || note.isPending} disabled={busy}>
                {mode === 'note' ? 'Add note' : <><Send /> Send</>}
              </Button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
