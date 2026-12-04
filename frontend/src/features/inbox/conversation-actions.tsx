'use client';

import { useQuery } from '@tanstack/react-query';
import { Bot, Check, ChevronDown, Clock, MoreHorizontal, RotateCcw, Tag, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { useAuth } from '@/lib/auth/auth-context';
import {
  assignConversation,
  changeLabels,
  fetchAiAgents,
  fetchLabels,
  fetchMembers,
  fetchTeams,
  handover,
  setAiHandling,
  updateConversation,
} from './api';
import { SnoozeDialog } from './snooze-dialog';
import type { ConversationDetail, UserSummary } from './types';
import { useConversationAction } from './use-conversation-action';

const PRIORITIES = ['URGENT', 'HIGH', 'NORMAL', 'LOW'] as const;

function AssignMenu({ c, run, pending }: { c: ConversationDetail; run: Run; pending: boolean }) {
  const { me, can } = useAuth();
  const [open, setOpen] = useState(false);
  const teams = useQuery({ queryKey: ['inbox', 'teams'], queryFn: fetchTeams, enabled: open, staleTime: 300_000 });
  const members = useQuery({ queryKey: ['inbox', 'members'], queryFn: fetchMembers, enabled: open && can('members:read'), staleTime: 300_000 });
  // Without members:read the team rosters still name everyone an agent can hand work to.
  const people = new Map<string, UserSummary>();
  for (const m of members.data?.items ?? []) people.set(m.user.id, m.user);
  for (const t of teams.data ?? []) for (const m of t.members) people.set(m.user.id, m.user);
  if (me) people.delete(me.id);
  const assign = (body: { assigneeId?: string | null; teamId?: string | null }, done: string) =>
    run(() => assignConversation(c.id, { ...body, expectedVersion: c.version }), done);

  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger asChild>
        <Button size="sm" disabled={pending} aria-label="Assign conversation">
          <UserRound />
          <span className="max-w-32 truncate">{c.assignee ? c.assignee.fullName : c.team ? c.team.name : 'Unassigned'}</span>
          <ChevronDown className="text-ink-muted" />
        </Button>
      </MenuTrigger>
      <MenuContent align="start" className="max-h-80 w-64 overflow-y-auto">
        {me && c.assigneeId !== me.id ? <MenuItem onSelect={() => assign({ assigneeId: me.id, teamId: c.teamId }, 'Assigned to you')}>Assign to me</MenuItem> : null}
        {c.assigneeId ? <MenuItem onSelect={() => assign({ assigneeId: null, teamId: c.teamId }, 'Unassigned')}>Unassign</MenuItem> : null}
        {people.size > 0 ? <MenuSeparator /> : null}
        {people.size > 0 ? <MenuLabel>People</MenuLabel> : null}
        {[...people.values()].map((u) => (
          <MenuItem key={u.id} onSelect={() => assign({ assigneeId: u.id, teamId: c.teamId }, `Assigned to ${u.fullName}`)}>
            <span className="flex-1 truncate">{u.fullName}</span>
            {c.assigneeId === u.id ? <Check className="text-spot" /> : null}
          </MenuItem>
        ))}
        {(teams.data?.length ?? 0) > 0 ? <MenuSeparator /> : null}
        {(teams.data?.length ?? 0) > 0 ? <MenuLabel>Teams</MenuLabel> : null}
        {teams.data?.map((t) => (
          <MenuItem key={t.id} onSelect={() => assign({ teamId: t.id }, `Sent to ${t.name}`)}>
            <span className="flex-1 truncate">{t.name}</span>
            {c.teamId === t.id ? <Check className="text-spot" /> : null}
          </MenuItem>
        ))}
        {teams.isPending || members.isFetching ? <p className="px-2 py-1.5 text-sm text-ink-muted">Loading people</p> : null}
      </MenuContent>
    </Menu>
  );
}

function LabelsMenu({ c, run, pending }: { c: ConversationDetail; run: Run; pending: boolean }) {
  const [open, setOpen] = useState(false);
  const labels = useQuery({ queryKey: ['inbox', 'labels'], queryFn: fetchLabels, enabled: open, staleTime: 300_000 });
  const applied = new Set(c.labels.map((l) => l.id));
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger asChild>
        <Button size="sm" variant="ghost" disabled={pending} aria-label="Labels">
          <Tag />
          <span className="hidden sm:inline">Labels</span>
        </Button>
      </MenuTrigger>
      <MenuContent align="end" className="max-h-80 overflow-y-auto">
        {labels.isPending ? <p className="px-2 py-1.5 text-sm text-ink-muted">Loading labels</p> : null}
        {labels.data?.length === 0 ? <p className="px-2 py-1.5 text-sm text-ink-muted">No labels yet. Admins create them in inbox settings.</p> : null}
        {labels.data?.map((l) => (
          <MenuItem
            key={l.id}
            onSelect={(e) => {
              e.preventDefault();
              run(() => changeLabels(c.id, [l.id], !applied.has(l.id)));
            }}
          >
            <span className="flex-1 truncate">{l.name}</span>
            {applied.has(l.id) ? <Check className="text-spot" /> : null}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

function MoreMenu({ c, run, pending }: { c: ConversationDetail; run: Run; pending: boolean }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const agents = useQuery({ queryKey: ['inbox', 'ai-agents'], queryFn: fetchAiAgents, enabled: open && !c.aiHandling && can('ai_agents:read'), staleTime: 300_000 });
  const activeAgents = (agents.data?.items ?? []).filter((a) => a.status === 'ACTIVE');
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger asChild>
        <Button size="icon" variant="ghost" disabled={pending} aria-label="More actions">
          <MoreHorizontal />
        </Button>
      </MenuTrigger>
      <MenuContent align="end" className="w-60">
        <MenuLabel>Priority</MenuLabel>
        {PRIORITIES.map((p) => (
          <MenuItem key={p} onSelect={() => run(() => updateConversation(c.id, { priority: p, expectedVersion: c.version }), `Priority set to ${p.toLowerCase()}`)}>
            <span className="flex-1 capitalize">{p.toLowerCase()}</span>
            {c.priority === p ? <Check className="text-spot" /> : null}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuLabel>AI agent</MenuLabel>
        {c.aiHandling ? (
          <>
            <MenuItem onSelect={() => run(() => handover(c.id), 'You have taken over from the AI agent')}>
              <Bot /> Take over from AI
            </MenuItem>
            <MenuItem onSelect={() => run(() => setAiHandling(c.id, false), 'AI agent turned off for this conversation')}>Turn AI off</MenuItem>
          </>
        ) : can('ai_agents:read') ? (
          activeAgents.length > 0 ? (
            activeAgents.map((a) => (
              <MenuItem key={a.id} onSelect={() => run(() => setAiHandling(c.id, true, a.id), `${a.name} is now handling this conversation`)}>
                <Bot /> <span className="truncate">Hand to {a.name}</span>
              </MenuItem>
            ))
          ) : (
            <p className="px-2 py-1.5 text-sm text-ink-muted">{agents.isPending ? 'Loading agents' : 'No active AI agent.'}</p>
          )
        ) : (
          <p className="px-2 py-1.5 text-sm text-ink-muted">AI is off for this conversation.</p>
        )}
      </MenuContent>
    </Menu>
  );
}

type Run = (fn: () => Promise<unknown>, done?: string) => void;

export function ConversationActions({ conversation: c, live }: { conversation: ConversationDetail; live: boolean }) {
  const { can } = useAuth();
  const action = useConversationAction(c.id, live);
  const [snoozing, setSnoozing] = useState(false);
  const run: Run = (fn, done) => action.mutate({ run: fn, done });
  const pending = action.isPending;
  if (!can('inbox:write')) return null;
  const closed = c.status === 'RESOLVED' || c.status === 'CLOSED';

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {can('inbox:assign') ? <AssignMenu c={c} run={run} pending={pending} /> : null}
      {closed || c.status === 'SNOOZED' ? (
        <Button size="sm" onClick={() => run(() => updateConversation(c.id, { status: 'OPEN', expectedVersion: c.version }), 'Conversation reopened')} disabled={pending}>
          <RotateCcw /> Reopen
        </Button>
      ) : null}
      {!closed ? (
        <Button size="sm" onClick={() => run(() => updateConversation(c.id, { status: 'RESOLVED', expectedVersion: c.version }), 'Conversation resolved')} loading={pending}>
          <Check /> Resolve
        </Button>
      ) : null}
      {!closed && c.status !== 'SNOOZED' ? (
        <Button size="sm" variant="ghost" onClick={() => setSnoozing(true)} disabled={pending} aria-label="Snooze">
          <Clock />
          <span className="hidden sm:inline">Snooze</span>
        </Button>
      ) : null}
      <LabelsMenu c={c} run={run} pending={pending} />
      <MoreMenu c={c} run={run} pending={pending} />
      <SnoozeDialog
        open={snoozing}
        onOpenChange={setSnoozing}
        pending={pending}
        onSnooze={(until) =>
          action.mutate(
            { run: () => updateConversation(c.id, { status: 'SNOOZED', snoozedUntil: until.toISOString(), expectedVersion: c.version }), done: 'Conversation snoozed' },
            { onSettled: () => setSnoozing(false) },
          )
        }
      />
    </div>
  );
}
