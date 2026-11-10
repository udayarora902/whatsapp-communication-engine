import { AgentAvailability, AssignmentStrategy } from '@prisma/client';
import {
  ConversationRoutingService,
  filterByAvailability,
  pickLeastBusy,
  pickRoundRobin,
} from './conversation-routing.service';

describe('routing strategies', () => {
  it('prefers online agents and falls back to away, never offline', () => {
    const all = [
      { userId: 'c', availability: AgentAvailability.OFFLINE },
      { userId: 'b', availability: AgentAvailability.AWAY },
      { userId: 'a', availability: AgentAvailability.ONLINE },
    ];
    expect(filterByAvailability(all)).toEqual(['a']);
    expect(filterByAvailability(all.filter((c) => c.userId !== 'a'))).toEqual(['b']);
    expect(filterByAvailability([all[0]])).toEqual([]);
  });

  it('rotates round robin in a stable order', () => {
    const candidates = ['a', 'b', 'c'];
    expect([0, 1, 2, 3, 4].map((i) => pickRoundRobin(candidates, i))).toEqual([
      'a',
      'b',
      'c',
      'a',
      'b',
    ]);
    expect(pickRoundRobin([], 3)).toBeNull();
  });

  it('picks the least busy candidate and treats missing counts as zero', () => {
    const counts = new Map([
      ['a', 4],
      ['b', 1],
    ]);
    expect(pickLeastBusy(['a', 'b', 'c'], counts)).toBe('c');
    expect(pickLeastBusy(['a', 'b'], counts)).toBe('b');
    expect(pickLeastBusy([], counts)).toBeNull();
  });
});

describe('ConversationRoutingService', () => {
  const memberships = [
    { userId: 'u1', availability: AgentAvailability.ONLINE },
    { userId: 'u2', availability: AgentAvailability.ONLINE },
    { userId: 'u3', availability: AgentAvailability.AWAY },
  ];
  let counter = 0;
  const prisma = {
    teamMember: {
      findMany: jest.fn().mockResolvedValue([{ userId: 'u1' }, { userId: 'u2' }, { userId: 'u3' }]),
    },
    organizationMember: {
      findMany: jest
        .fn()
        .mockImplementation(({ where }: { where: { userId?: { in: string[] } } }) =>
          Promise.resolve(
            memberships.filter((m) => !where.userId || where.userId.in.includes(m.userId)),
          ),
        ),
    },
    conversation: {
      groupBy: jest.fn().mockResolvedValue([
        { assigneeId: 'u1', _count: { _all: 5 } },
        { assigneeId: 'u2', _count: { _all: 2 } },
      ]),
    },
  };
  const redis = {
    key: (...parts: string[]) => parts.join(':'),
    client: { incr: jest.fn().mockImplementation(() => Promise.resolve(++counter)) },
  };
  const service = new ConversationRoutingService(prisma as never, redis as never);
  const team = { id: 't1', assignmentStrategy: AssignmentStrategy.ROUND_ROBIN };

  beforeEach(() => {
    counter = 0;
  });

  it('returns null for manual teams without touching redis', async () => {
    const picked = await service.pickForTeam('org', {
      ...team,
      assignmentStrategy: AssignmentStrategy.MANUAL,
    });
    expect(picked).toBeNull();
    expect(redis.client.incr).not.toHaveBeenCalled();
  });

  it('cycles through online members with the redis counter', async () => {
    const first = await service.pickForTeam('org', team);
    const second = await service.pickForTeam('org', team);
    const third = await service.pickForTeam('org', team);
    expect([first, second, third]).toEqual(['u1', 'u2', 'u1']);
    expect(redis.client.incr).toHaveBeenCalledWith('inbox:rr:org:t1');
  });

  it('uses a single groupBy for least busy selection', async () => {
    prisma.conversation.groupBy.mockClear();
    const picked = await service.pickForTeam('org', team, AssignmentStrategy.LEAST_BUSY);
    expect(picked).toBe('u2');
    expect(prisma.conversation.groupBy).toHaveBeenCalledTimes(1);
  });
});
