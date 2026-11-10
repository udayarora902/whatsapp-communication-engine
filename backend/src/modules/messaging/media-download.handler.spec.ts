import { UnrecoverableError } from 'bullmq';
import { ProviderError } from '../channels/providers/provider.errors';
import { MediaDownloadHandler, mediaDownloadJobId, normalizeMime } from './media-download.handler';

function build(download: jest.Mock) {
  const message = {
    id: 'msg-1',
    organizationId: 'org-1',
    channelId: 'chan-1',
    mediaKey: null,
    payload: { media: { providerMediaId: 'm-1', mimeType: 'image/jpeg' }, mediaStatus: 'pending' },
  };
  const prisma = {
    message: {
      findFirst: jest.fn().mockResolvedValue(message),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const channels = {
    loadWithContext: jest.fn().mockResolvedValue({
      channel: { organizationId: 'org-1', provider: 'MOCK' },
      ctx: {},
    }),
  };
  const registry = { resolve: () => ({ downloadMedia: download }) };
  const storage = {
    buildKey: jest.fn().mockReturnValue('org-1/inbound-media/x.jpg'),
    put: jest.fn().mockResolvedValue({}),
  };
  const handler = new MediaDownloadHandler(
    prisma as never,
    channels as never,
    registry as never,
    storage as never,
  );
  const lastPayload = () => prisma.message.updateMany.mock.calls.at(-1)[0].data.payload;
  return { handler, prisma, storage, lastPayload };
}

const job = (attemptsMade = 0) => ({
  data: { messageId: 'msg-1', organizationId: 'org-1' },
  attemptsMade,
  opts: { attempts: 5 },
});

describe('MediaDownloadHandler', () => {
  it('uses a three part job id', () => {
    expect(mediaDownloadJobId('abc').split(':')).toEqual(['media', 'abc', 'download']);
    expect(normalizeMime('audio/ogg; codecs=opus')).toBe('audio/ogg');
  });

  it('stores allowed media and records the size', async () => {
    const { handler, storage, lastPayload } = build(
      jest.fn().mockResolvedValue({ buffer: Buffer.from('abc'), mimeType: 'image/jpeg' }),
    );
    await expect(handler.handle(job())).resolves.toBe('stored');
    expect(storage.put).toHaveBeenCalledWith(
      'org-1/inbound-media/x.jpg',
      Buffer.from('abc'),
      'image/jpeg',
    );
    expect(lastPayload()).toMatchObject({ mediaStatus: 'stored', mediaSize: 3 });
  });

  it('rethrows retryable failures until the last attempt, then marks failed', async () => {
    const outage = new ProviderError('down', { code: 'PROVIDER_UNAVAILABLE', kind: 'RETRYABLE' });
    const { handler, prisma, lastPayload } = build(jest.fn().mockRejectedValue(outage));
    await expect(handler.handle(job(0))).rejects.toBe(outage);
    expect(prisma.message.updateMany).not.toHaveBeenCalled();
    await expect(handler.handle(job(4))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(lastPayload()).toMatchObject({ mediaStatus: 'failed' });
  });

  it('rejects oversized media without retrying', async () => {
    const tooLarge = new ProviderError('big', { code: 'MEDIA_TOO_LARGE', kind: 'TERMINAL' });
    const { handler, lastPayload } = build(jest.fn().mockRejectedValue(tooLarge));
    await expect(handler.handle(job())).resolves.toBe('rejected');
    expect(lastPayload()).toMatchObject({
      mediaStatus: 'rejected',
      mediaError: { reason: 'too_large' },
    });
  });
});
