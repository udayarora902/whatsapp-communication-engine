import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { validate as isUuid } from 'uuid';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PrincipalService } from '../auth/principal.service';
import { TokenService } from '../auth/token.service';
import { AuthorizationService } from '../rbac/authorization.service';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import {
  INBOX_SOCKET_EVENTS,
  InboxRealtimeService,
  conversationRoom,
  orgRoom,
  userRoom,
} from './inbox-realtime.service';

interface SocketContext {
  principal: AuthPrincipal;
  organizationId: string;
}

type InboxSocket = Socket & { data: Partial<SocketContext> };

@WebSocketGateway({ namespace: '/inbox', cors: { origin: true, credentials: true } })
export class InboxGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(InboxGateway.name);

  @WebSocketServer()
  server?: Namespace;

  constructor(
    private readonly tokens: TokenService,
    private readonly principals: PrincipalService,
    private readonly authorization: AuthorizationService,
    private readonly prisma: PrismaService,
    private readonly realtime: InboxRealtimeService,
  ) {}

  afterInit(server: Namespace): void {
    this.realtime.bind(server);
    // Authentication runs as middleware so a rejected client gets connect_error and never
    // reaches handleConnection.
    server.use((socket, next) => {
      this.authenticate(socket as InboxSocket)
        .then(() => next())
        .catch((error: Error) => next(error));
    });
  }

  async handleConnection(client: InboxSocket): Promise<void> {
    const { principal, organizationId } = client.data;
    if (!principal || !organizationId || !principal.userId) {
      client.disconnect(true);
      return;
    }
    await client.join([orgRoom(organizationId), userRoom(principal.userId)]);
    client.emit('connected', { organizationId, userId: principal.userId });
  }

  @SubscribeMessage('typing.start')
  typingStart(@ConnectedSocket() client: InboxSocket, @MessageBody() body: unknown): void {
    this.broadcastTyping(client, body, true);
  }

  @SubscribeMessage('typing.stop')
  typingStop(@ConnectedSocket() client: InboxSocket, @MessageBody() body: unknown): void {
    this.broadcastTyping(client, body, false);
  }

  @SubscribeMessage('conversation.subscribe')
  async subscribe(
    @ConnectedSocket() client: InboxSocket,
    @MessageBody() body: unknown,
  ): Promise<{ ok: boolean; conversationId?: string }> {
    const { organizationId } = client.data;
    const conversationId = this.conversationIdFrom(body);
    if (!organizationId || !conversationId) {
      return { ok: false };
    }
    const exists = await this.prisma.conversation.findFirst({
      where: { id: conversationId, organizationId },
      select: { id: true },
    });
    if (!exists) {
      return { ok: false };
    }
    await client.join(conversationRoom(conversationId));
    return { ok: true, conversationId };
  }

  private broadcastTyping(client: InboxSocket, body: unknown, typing: boolean): void {
    const { organizationId, principal } = client.data;
    const conversationId = this.conversationIdFrom(body);
    if (!organizationId || !principal || !conversationId) {
      return;
    }
    client.to(orgRoom(organizationId)).emit(INBOX_SOCKET_EVENTS.TYPING, {
      conversationId,
      userId: principal.userId,
      typing,
    });
  }

  private conversationIdFrom(body: unknown): string | null {
    const value =
      typeof body === 'string'
        ? body
        : body && typeof body === 'object'
          ? (body as Record<string, unknown>).conversationId
          : undefined;
    return typeof value === 'string' && isUuid(value) ? value : null;
  }

  private async authenticate(socket: InboxSocket): Promise<void> {
    const auth = (socket.handshake.auth ?? {}) as Record<string, unknown>;
    const header = socket.handshake.headers.authorization;
    const token =
      typeof auth.token === 'string' && auth.token.length > 0
        ? auth.token
        : header?.startsWith('Bearer ')
          ? header.slice(7)
          : undefined;
    const orgHeader = socket.handshake.headers['x-organization-id'];
    const organizationId =
      typeof auth.organizationId === 'string'
        ? auth.organizationId
        : typeof orgHeader === 'string'
          ? orgHeader
          : undefined;
    if (!token || !organizationId || !isUuid(organizationId)) {
      throw new Error('UNAUTHORIZED');
    }
    let userId: string;
    let tokenId: string;
    let sessionId: string | undefined;
    try {
      const payload = await this.tokens.verifyAccess(token);
      userId = payload.sub;
      tokenId = payload.jti;
      // The session id lets SSO sessions that satisfied MFA at the identity provider pass the
      // organization's requireMfa policy, exactly as they do over HTTP.
      sessionId = payload.sid;
    } catch {
      throw new Error('UNAUTHORIZED');
    }
    const principal = await this.principals.buildUserPrincipal(
      userId,
      organizationId,
      tokenId,
      sessionId,
    );
    if (!principal || !this.authorization.hasAll(principal, [PERMISSIONS.INBOX_READ])) {
      this.logger.debug(`Socket rejected for user ${userId} on organization ${organizationId}`);
      throw new Error('FORBIDDEN');
    }
    socket.data.principal = principal;
    socket.data.organizationId = organizationId;
  }
}
