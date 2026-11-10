import { ActorType } from '@prisma/client';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import {
  buildVisibilityScope,
  hasFullInboxVisibility,
  isConversationVisible,
} from './conversation-visibility';

function principal(overrides: Partial<AuthPrincipal>): AuthPrincipal {
  return {
    actorType: ActorType.USER,
    userId: 'agent-1',
    organizationId: 'org',
    permissions: [PERMISSIONS.INBOX_READ, PERMISSIONS.INBOX_WRITE],
    isPlatformAdmin: false,
    ...overrides,
  };
}

describe('conversation visibility', () => {
  it('gives full visibility to managers, assigners, platform admins and api keys', () => {
    expect(hasFullInboxVisibility(principal({ permissions: [PERMISSIONS.INBOX_MANAGE] }))).toBe(
      true,
    );
    expect(hasFullInboxVisibility(principal({ permissions: [PERMISSIONS.INBOX_ASSIGN] }))).toBe(
      true,
    );
    expect(hasFullInboxVisibility(principal({ isPlatformAdmin: true }))).toBe(true);
    expect(
      hasFullInboxVisibility(
        principal({ actorType: ActorType.API_KEY, userId: undefined, apiKeyId: 'k' }),
      ),
    ).toBe(true);
    expect(
      buildVisibilityScope(principal({ permissions: [PERMISSIONS.INBOX_MANAGE] }), []),
    ).toBeNull();
  });

  it('narrows plain agents to own, unassigned and team conversations', () => {
    const scope = buildVisibilityScope(principal({}), ['team-a']);
    expect(scope).toEqual({
      OR: [{ assigneeId: 'agent-1' }, { assigneeId: null }, { teamId: { in: ['team-a'] } }],
    });
    expect(buildVisibilityScope(principal({}), [])).toEqual({
      OR: [{ assigneeId: 'agent-1' }, { assigneeId: null }],
    });
  });

  it('evaluates single conversations with the same rules', () => {
    const agent = principal({});
    expect(isConversationVisible(agent, [], { assigneeId: 'agent-1', teamId: null })).toBe(true);
    expect(isConversationVisible(agent, [], { assigneeId: null, teamId: null })).toBe(true);
    expect(isConversationVisible(agent, [], { assigneeId: 'other', teamId: null })).toBe(false);
    expect(isConversationVisible(agent, ['t1'], { assigneeId: 'other', teamId: 't1' })).toBe(true);
    expect(isConversationVisible(agent, ['t2'], { assigneeId: 'other', teamId: 't1' })).toBe(false);
  });
});
