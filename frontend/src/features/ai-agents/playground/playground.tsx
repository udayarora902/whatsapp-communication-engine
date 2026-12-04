'use client';

import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { describeError } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { usePlayground, useSubmitFeedback } from '../api';
import { formatUsdMicros, type PlaygroundResult } from '../types';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  result?: PlaygroundResult;
  rated?: 'up' | 'down';
}

function Details({ result }: { result: PlaygroundResult }) {
  const sources = [...new Map(result.retrievedChunks.map((c) => [c.sourceId ?? c.chunkId, c])).values()];
  return (
    <div className="mt-1.5 grid gap-1.5 text-2xs text-ink-soft">
      {result.escalated ? <Badge tone="warning">handed to a person{result.escalationReason ? `: ${result.escalationReason}` : ''}</Badge> : null}
      {result.toolCalls.length > 0 ? (
        <div className="grid gap-0.5" aria-label="Tool calls">
          <span className="label-caps">Tools used</span>
          {result.toolCalls.map((t, i) => (
            <details key={i}>
              <summary className={cn('cursor-pointer', !t.ok && 'text-critical')}>
                {t.name} {t.ok ? '' : `failed${t.error ? `: ${t.error}` : ''}`} ({t.durationMs} ms)
              </summary>
              <pre className="mt-1 max-h-40 overflow-auto bg-paper-sunk p-2 font-mono whitespace-pre-wrap">{JSON.stringify({ input: t.input, output: t.output }, null, 2)}</pre>
            </details>
          ))}
        </div>
      ) : null}
      {sources.length > 0 ? (
        <div className="grid gap-0.5" aria-label="Cited sources">
          <span className="label-caps">Sources</span>
          {sources.map((c) => (
            <details key={c.chunkId}>
              <summary className="cursor-pointer">{c.sourceName ?? 'Removed source'}</summary>
              <p className="mt-1 bg-paper-sunk p-2 whitespace-pre-wrap">{c.content?.slice(0, 600)}</p>
            </details>
          ))}
        </div>
      ) : null}
      <span className="tabular-nums text-ink-muted">
        {result.usage.inputTokens + result.usage.outputTokens} tokens, {formatUsdMicros(result.costMicros)}
      </span>
    </div>
  );
}

// Runs the real pipeline (knowledge, tools, rules) against a scratch transcript; nothing is sent
// to customers, but each turn is a billable run and is listed under Runs.
export function Playground({ agentId, canWrite }: { agentId: string; canWrite: boolean }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const play = usePlayground(agentId);
  const feedback = useSubmitFeedback(agentId);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns.length, play.isPending]);

  const send = async (transcript: Turn[]) => {
    setFailed(null);
    try {
      const result = await play.mutateAsync(transcript.map(({ role, content }) => ({ role, content })));
      setTurns([...transcript, { role: 'assistant', content: result.reply, result }]);
    } catch (e) {
      setFailed(describeError(e));
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const content = text.trim();
    if (!content || play.isPending) return;
    const next = [...turns, { role: 'user' as const, content: content.slice(0, 4000) }];
    setTurns(next);
    setText('');
    void send(next.slice(-40));
  };

  const rate = async (index: number, rating: 'up' | 'down') => {
    const runId = turns[index]?.result?.runId;
    if (!runId) return;
    try {
      await feedback.mutateAsync({ runId, rating });
      setTurns((ts) => ts.map((t, i) => (i === index ? { ...t, rated: rating } : t)));
    } catch (e) {
      toast.error(describeError(e));
    }
  };

  return (
    <section aria-label="Playground" className="flex min-h-[28rem] flex-col border border-rule bg-sheet">
      <div className="flex items-center justify-between border-b border-rule px-3 py-2">
        <h2 className="run-in text-base">Playground</h2>
        <Button size="sm" variant="ghost" onClick={() => setTurns([])} disabled={turns.length === 0 || play.isPending}>
          Start over
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3" aria-live="polite">
        {turns.length === 0 ? (
          <p className="text-sm text-ink-soft">Ask what a customer would ask. Replies use saved settings, so save changes first.</p>
        ) : null}
        <ol className="grid gap-3">
          {turns.map((t, i) => (
            <li key={i} className={cn('grid max-w-[90%] gap-0.5', t.role === 'user' ? 'justify-self-end' : 'justify-self-start')}>
              <span className="label-caps">{t.role === 'user' ? 'Customer' : 'Agent'}</span>
              <p className={cn('px-3 py-2 text-sm whitespace-pre-wrap', t.role === 'user' ? 'bg-spot-tint' : 'border border-rule bg-paper')} data-testid={t.role === 'assistant' ? 'agent-reply' : undefined}>
                {t.content}
              </p>
              {t.result ? <Details result={t.result} /> : null}
              {t.result ? (
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" aria-label="Good reply" aria-pressed={t.rated === 'up'} disabled={!!t.rated} onClick={() => void rate(i, 'up')}>
                    <ThumbsUp />
                  </Button>
                  <Button size="sm" variant="ghost" aria-label="Bad reply" aria-pressed={t.rated === 'down'} disabled={!!t.rated} onClick={() => void rate(i, 'down')}>
                    <ThumbsDown />
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
        {play.isPending ? <p className="mt-3 text-sm text-ink-muted" role="status">Agent is replying</p> : null}
        {failed ? (
          <div role="alert" className="mt-3 flex items-center gap-2 text-sm text-critical">
            {failed}
            <Button size="sm" onClick={() => void send(turns)}>
              Try again
            </Button>
          </div>
        ) : null}
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="flex items-end gap-2 border-t border-rule p-2">
        <Textarea
          aria-label="Message to the agent"
          className="min-h-10"
          rows={2}
          maxLength={4000}
          value={text}
          disabled={!canWrite}
          placeholder={canWrite ? 'Where is my order?' : 'You need AI agent write access to test'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) submit(e);
          }}
        />
        <Button type="submit" variant="primary" loading={play.isPending} disabled={!canWrite || !text.trim()}>
          Send
        </Button>
      </form>
    </section>
  );
}
