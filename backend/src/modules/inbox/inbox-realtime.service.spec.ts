import { EventEmitter } from 'node:events';
import { RedisService } from '../../infra/redis/redis.service';
import {
  InboxRealtimeService,
  conversationRoom,
  orgRoom,
  userRoom,
} from './inbox-realtime.service';

// In-memory stand-in for Redis pub/sub: publish fans out to every duplicated subscriber.
function fakeRedis(): RedisService {
  const bus = new EventEmitter();
  const makeClient = (): Record<string, unknown> => {
    const client = new EventEmitter() as EventEmitter & Record<string, unknown>;
    client.publish = async (channel: string, message: string) => {
      bus.emit('message', channel, message);
      return 1;
    };
    client.duplicate = () => {
      const sub = makeClient() as EventEmitter & Record<string, unknown>;
      sub.subscribe = async (channel: string) => {
        bus.on('message', (ch: string, msg: string) => {
          if (ch === channel) sub.emit('message', ch, msg);
        });
        return 1;
      };
      sub.quit = async () => 'OK';
      return sub;
    };
    return client;
  };
  return {
    client: makeClient(),
    key: (...parts: string[]) => ['wce', ...parts].join(':'),
  } as unknown as RedisService;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('InboxRealtimeService', () => {
  it('publishes even when no server is bound, so worker events reach API processes', async () => {
    const redis = fakeRedis();
    const worker = new InboxRealtimeService(redis);
    const api = new InboxRealtimeService(redis);
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    api.bind({ to });
    expect(worker.isBound).toBe(false);
    expect(worker.emitToOrganization('org', 'conversation.updated', { a: 1 })).toBe(true);
    await flush();
    expect(to).toHaveBeenCalledWith(orgRoom('org'));
    expect(emit).toHaveBeenCalledWith('conversation.updated', { a: 1 });
    await api.onModuleDestroy();
  });

  it('routes to user and conversation rooms and survives emitter failures', async () => {
    const redis = fakeRedis();
    const service = new InboxRealtimeService(redis);
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    service.bind({ to });
    service.emitToUser('u1', 'e', {});
    service.emitToConversation('c1', 'e', {});
    await flush();
    expect(to).toHaveBeenCalledWith(userRoom('u1'));
    expect(to).toHaveBeenCalledWith(conversationRoom('c1'));
    expect(emit).toHaveBeenCalledTimes(2);
    service.bind({
      to: () => ({
        emit: () => {
          throw new Error('boom');
        },
      }),
    });
    expect(() => service.emitToOrganization('org', 'e', {})).not.toThrow();
    await flush();
    await service.onModuleDestroy();
  });
});
