import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type Redis from 'ioredis';
import { RedisService } from '../../infra/redis/redis.service';

// Socket.IO only lives in API processes, but many events originate in the worker (inbound
// messages, delivery statuses). Every emit is therefore published to Redis, and each API
// process that has bound a namespace forwards messages to its own sockets. This also keeps
// several API replicas consistent without a Socket.IO adapter.
export interface RealtimeEmitter {
  to(room: string): { emit(event: string, payload: unknown): unknown };
}

export const INBOX_SOCKET_EVENTS = {
  MESSAGE_CREATED: 'message.created',
  MESSAGE_STATUS: 'message.status',
  CONVERSATION_UPDATED: 'conversation.updated',
  NOTIFICATION_CREATED: 'notification.created',
  TYPING: 'typing',
} as const;

export function orgRoom(organizationId: string): string {
  return `org:${organizationId}`;
}

export function userRoom(userId: string): string {
  return `user:${userId}`;
}

export function conversationRoom(conversationId: string): string {
  return `conversation:${conversationId}`;
}

interface RealtimeEnvelope {
  room: string;
  event: string;
  payload: unknown;
}

@Injectable()
export class InboxRealtimeService implements OnModuleDestroy {
  private readonly logger = new Logger(InboxRealtimeService.name);
  private emitter: RealtimeEmitter | null = null;
  private subscriber: Redis | null = null;

  constructor(private readonly redis: RedisService) {}

  get channel(): string {
    return this.redis.key('realtime', 'inbox');
  }

  // Called by the gateway in API processes. Starts forwarding bridged events to local sockets.
  bind(emitter: RealtimeEmitter): void {
    this.emitter = emitter;
    if (this.subscriber) {
      return;
    }
    this.subscriber = this.redis.client.duplicate();
    this.subscriber.on('message', (_channel: string, raw: string) => this.deliverLocally(raw));
    this.subscriber.subscribe(this.channel).catch((error: Error) => {
      this.logger.error(`Realtime subscription failed: ${error.message}`);
    });
  }

  get isBound(): boolean {
    return this.emitter !== null;
  }

  emitToOrganization(organizationId: string, event: string, payload: unknown): boolean {
    return this.publish(orgRoom(organizationId), event, payload);
  }

  emitToUser(userId: string, event: string, payload: unknown): boolean {
    return this.publish(userRoom(userId), event, payload);
  }

  emitToConversation(conversationId: string, event: string, payload: unknown): boolean {
    return this.publish(conversationRoom(conversationId), event, payload);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.subscriber) {
      await this.subscriber.quit().catch(() => undefined);
      this.subscriber = null;
    }
  }

  private publish(room: string, event: string, payload: unknown): boolean {
    const envelope: RealtimeEnvelope = { room, event, payload };
    this.redis.client.publish(this.channel, JSON.stringify(envelope)).catch((error: Error) => {
      this.logger.warn(`Realtime publish failed for ${event}: ${error.message}`);
    });
    return true;
  }

  private deliverLocally(raw: string): void {
    if (!this.emitter) {
      return;
    }
    try {
      const envelope = JSON.parse(raw) as RealtimeEnvelope;
      this.emitter.to(envelope.room).emit(envelope.event, envelope.payload);
    } catch (error) {
      this.logger.warn(`Realtime delivery failed: ${(error as Error).message}`);
    }
  }
}
