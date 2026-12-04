import { cn } from '@/lib/utils';
import type { SavedReply } from './types';

// "/" at the start of an empty draft opens the picker; the text after it filters by shortcut or title.
export function slashQuery(text: string): string | null {
  const match = /^\/(\S*)$/.exec(text);
  return match ? (match[1] ?? '').toLowerCase() : null;
}

export function filterSavedReplies(replies: SavedReply[], q: string): SavedReply[] {
  return replies
    .filter((r) => r.shortcut.toLowerCase().includes(q) || r.title.toLowerCase().includes(q))
    .slice(0, 8);
}

export function SavedReplyPicker({
  id,
  replies,
  active,
  loading,
  error,
  onPick,
}: {
  id: string;
  replies: SavedReply[];
  active: number;
  loading: boolean;
  error: boolean;
  onPick: (r: SavedReply) => void;
}) {
  return (
    <div className="absolute inset-x-3 bottom-full z-20 mb-1 max-h-72 overflow-y-auto rounded-panel border border-rule bg-sheet p-1 shadow-pop">
      <p className="label-caps px-2 py-1">Saved replies</p>
      {loading ? <p className="px-2 py-1.5 text-sm text-ink-muted">Loading saved replies</p> : null}
      {error ? <p className="px-2 py-1.5 text-sm text-critical">Saved replies did not load.</p> : null}
      {!loading && !error && replies.length === 0 ? (
        <p className="px-2 py-1.5 text-sm text-ink-muted">No saved reply matches. Admins add them under Settings, Inbox.</p>
      ) : null}
      <ul role="listbox" id={id} aria-label="Saved replies">
        {replies.map((r, i) => (
          <li
            key={r.id}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === active}
            onMouseDown={(e) => {
              // Keep focus in the textarea while picking with the mouse.
              e.preventDefault();
              onPick(r);
            }}
            className={cn('grid cursor-default gap-0.5 rounded-control px-2 py-1.5', i === active ? 'bg-spot-tint' : 'hover:bg-paper-sunk')}
          >
            <span className="flex items-baseline gap-2 text-sm">
              <span className="run-in text-ink">/{r.shortcut}</span>
              <span className="truncate text-ink-soft">{r.title}</span>
            </span>
            <span className="line-clamp-1 text-2xs text-ink-muted">{r.body}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
