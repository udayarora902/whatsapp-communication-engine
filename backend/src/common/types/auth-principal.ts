import { ActorType } from '@prisma/client';

export interface AuthPrincipal {
  actorType: ActorType;
  userId?: string;
  apiKeyId?: string;
  organizationId?: string;
  memberId?: string;
  roleKey?: string;
  permissions: string[];
  isPlatformAdmin: boolean;
  tokenId?: string;
}

export interface RequestContext {
  requestId: string;
  principal?: AuthPrincipal;
  organizationId?: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface AccessTokenPayload {
  sub: string;
  jti: string;
  type: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  jti: string;
  familyId: string;
  type: 'refresh';
}
