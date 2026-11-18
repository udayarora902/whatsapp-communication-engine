import { HttpStatus } from '@nestjs/common';
import { Channel, ChannelStatus, ProviderKind } from '@prisma/client';
import { DomainError, InvalidStateDomainError } from '../../common/errors/domain.errors';
import { asRecord } from './channel-credentials.service';

// Capabilities introduced after channels were first stored. A row created earlier has no value
// for them, so the provider default applies; an explicit stored false always wins.
const LATE_CAPABILITY_DEFAULTS: Record<ProviderKind, Record<string, boolean>> = {
  [ProviderKind.META_CLOUD]: { contacts: true, commerce: true, flows: true, reactions: true },
  [ProviderKind.MOCK]: { contacts: true, commerce: true, flows: true, reactions: true },
  [ProviderKind.EVOLUTION]: { contacts: false, commerce: false, flows: false, reactions: false },
};

export function hasCapability(channel: Channel, capability: string): boolean {
  const stored = asRecord(channel.capabilities)[capability];
  if (typeof stored === 'boolean') {
    return stored;
  }
  return LATE_CAPABILITY_DEFAULTS[channel.provider]?.[capability] === true;
}

// Used before enqueueing so callers get a synchronous, typed error instead of a dead letter job.
export function assertChannelUsable(channel: Channel, capability?: string): void {
  if (channel.status !== ChannelStatus.CONNECTED) {
    throw new InvalidStateDomainError(`Channel is ${channel.status.toLowerCase()}`, {
      code: 'CHANNEL_NOT_CONNECTED',
      channelId: channel.id,
      status: channel.status,
    });
  }
  if (capability && !hasCapability(channel, capability)) {
    throw new DomainError(
      'CAPABILITY_NOT_SUPPORTED',
      `Channel does not support ${capability} messages`,
      HttpStatus.UNPROCESSABLE_ENTITY,
      { channelId: channel.id, capability },
    );
  }
}

// Unofficial providers are always labelled as such in responses, whatever was stored at creation,
// so a stale capabilities row can never present an EVOLUTION channel as template capable.
export function presentChannel<T extends Channel>(channel: T): T {
  if (channel.provider !== ProviderKind.EVOLUTION) {
    return channel;
  }
  return {
    ...channel,
    capabilities: {
      ...asRecord(channel.capabilities),
      unofficial: true,
      template: false,
      templateManagement: false,
      interactive: false,
      reactions: false,
      contacts: false,
      commerce: false,
      flows: false,
    },
  };
}
