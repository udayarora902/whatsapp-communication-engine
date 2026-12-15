import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { MockStatusSimulator } from './mock-status-simulator.service';
import { WebhookInboundJobData } from './webhook-jobs';

function setup(values: Record<string, unknown>, add = jest.fn().mockResolvedValue(undefined)) {
  const config = { get: (key: string) => values[key] } as unknown as ConfigService;
  const queue = { add } as unknown as Queue<WebhookInboundJobData>;
  return { simulator: new MockStatusSimulator(queue, config), add };
}

const channel = { id: 'chan-1', externalId: 'mock-123' };
const now = new Date('2026-12-15T10:00:00Z');

describe('MockStatusSimulator', () => {
  it('does nothing when the setting is off', async () => {
    const { simulator, add } = setup({ 'integrations.mockAutoStatus': false, env: 'development' });
    await simulator.schedule(channel, 'wamid.mock.1', now);
    expect(add).not.toHaveBeenCalled();
  });

  it('never runs in production even when switched on', async () => {
    const { simulator, add } = setup({ 'integrations.mockAutoStatus': true, env: 'production' });
    await simulator.schedule(channel, 'wamid.mock.1', now);
    expect(add).not.toHaveBeenCalled();
  });

  it('queues delivered then read as Meta shaped status webhooks with delays', async () => {
    const { simulator, add } = setup({ 'integrations.mockAutoStatus': true, env: 'development' });
    await simulator.schedule(channel, 'wamid.mock.1', now);
    expect(add).toHaveBeenCalledTimes(2);
    const [first, second] = add.mock.calls;
    expect(first[2]).toMatchObject({ delay: 1500 });
    expect(second[2]).toMatchObject({ delay: 4000 });
    const status = (call: unknown[]) => {
      const body = (call[1] as WebhookInboundJobData).body as {
        entry: {
          changes: {
            value: {
              statuses: { id: string; status: string }[];
              metadata: { phone_number_id: string };
            };
          }[];
        }[];
      };
      return body.entry[0].changes[0].value;
    };
    expect(status(first).statuses[0]).toMatchObject({ id: 'wamid.mock.1', status: 'delivered' });
    expect(status(second).statuses[0]).toMatchObject({ id: 'wamid.mock.1', status: 'read' });
    expect(status(first).metadata.phone_number_id).toBe('mock-123');
    expect(first[2].jobId).not.toBe(second[2].jobId);
  });

  it('swallows a queue failure so the send itself still succeeds', async () => {
    const add = jest.fn().mockRejectedValue(new Error('redis down'));
    const { simulator } = setup({ 'integrations.mockAutoStatus': true, env: 'development' }, add);
    await expect(simulator.schedule(channel, 'wamid.mock.1', now)).resolves.toBeUndefined();
  });
});
