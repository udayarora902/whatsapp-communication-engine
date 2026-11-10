import { Injectable } from '@nestjs/common';
import { Channel, WhatsAppAccount } from '@prisma/client';
import { EncryptionService } from '../../infra/crypto/encryption.service';
import { PrismaService, TransactionClient } from '../../infra/prisma/prisma.service';
import { ProviderContext } from './providers/provider.interface';

export type ChannelWithAccount = Channel & { whatsappAccount: WhatsAppAccount | null };

// Owns the encrypted ProviderCredential rows. Plaintext only ever exists inside a ProviderContext
// built for a single provider call, and this service is the only writer of ciphertext.
@Injectable()
export class ChannelCredentialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
  ) {}

  async store(
    channelId: string,
    kind: string,
    secret: string,
    tx?: TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    const encrypted = this.encryption.encrypt(secret);
    await client.providerCredential.upsert({
      where: { channelId_kind: { channelId, kind } },
      create: {
        channelId,
        kind,
        ciphertext: encrypted.ciphertext,
        keyVersion: encrypted.keyVersion,
      },
      update: {
        ciphertext: encrypted.ciphertext,
        keyVersion: encrypted.keyVersion,
        rotatedAt: new Date(),
      },
    });
  }

  async remove(channelId: string, tx?: TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.providerCredential.deleteMany({ where: { channelId } });
  }

  async decryptAll(channelId: string): Promise<Record<string, string>> {
    const rows = await this.prisma.providerCredential.findMany({ where: { channelId } });
    const out: Record<string, string> = {};
    for (const row of rows) {
      out[row.kind] = this.encryption.decrypt(row.ciphertext);
    }
    return out;
  }

  async buildContext(channel: ChannelWithAccount): Promise<ProviderContext> {
    return {
      channelId: channel.id,
      organizationId: channel.organizationId,
      externalId: channel.externalId,
      wabaId: channel.whatsappAccount?.wabaId ?? null,
      settings: asRecord(channel.settings),
      credentials: await this.decryptAll(channel.id),
    };
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
