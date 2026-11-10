import { ActorType, Prisma } from '@prisma/client';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PERMISSIONS } from '../rbac/permissions.catalog';

const FULL_VISIBILITY_PERMISSIONS: readonly string[] = [
  PERMISSIONS.INBOX_MANAGE,
  PERMISSIONS.INBOX_ASSIGN,
];

// Managers and anyone who can reassign work see the whole inbox. API keys act on behalf of the
// organization rather than a person, so they are never narrowed to personal assignments.
export function hasFullInboxVisibility(principal: AuthPrincipal): boolean {
  if (principal.isPlatformAdmin || principal.actorType !== ActorType.USER || !principal.userId) {
    return true;
  }
  const granted = new Set(principal.permissions);
  return FULL_VISIBILITY_PERMISSIONS.some((p) => granted.has(p));
}

// Agents see what is assigned to them, what nobody owns yet, and what belongs to their teams.
export function buildVisibilityScope(
  principal: AuthPrincipal,
  teamIds: readonly string[],
): Prisma.ConversationWhereInput | null {
  if (hasFullInboxVisibility(principal)) {
    return null;
  }
  const clauses: Prisma.ConversationWhereInput[] = [
    { assigneeId: principal.userId },
    { assigneeId: null },
  ];
  if (teamIds.length > 0) {
    clauses.push({ teamId: { in: [...teamIds] } });
  }
  return { OR: clauses };
}

export function isConversationVisible(
  principal: AuthPrincipal,
  teamIds: readonly string[],
  conversation: { assigneeId: string | null; teamId: string | null },
): boolean {
  if (hasFullInboxVisibility(principal)) {
    return true;
  }
  return (
    conversation.assigneeId === null ||
    conversation.assigneeId === principal.userId ||
    (conversation.teamId !== null && teamIds.includes(conversation.teamId))
  );
}
