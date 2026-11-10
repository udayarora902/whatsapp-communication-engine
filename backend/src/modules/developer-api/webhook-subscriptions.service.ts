import { Injectable } from '@nestjs/common';
import { Prisma, WebhookSubscription } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { EncryptionService } from '../../infra/crypto/encryption.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotFoundDomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import {
  CreateWebhookSubscriptionDto,
  UpdateWebhookSubscriptionDto,
} from './dto/webhook-subscriptions.dto';
import {
  decodeSecretBundle,
  encodeSecretBundle,
  validateCustomHeaders,
  WebhookSecretBundle,
} from './webhook-secret-bundle';
import { assertWebhookUrl } from './webhook-target.policy';

export type PublicSubscription = Omit<WebhookSubscription, 'secretCiphertext'> & {
  // Values are never returned because custom headers usually carry credentials.
  customHeaderNames: string[];
};

const SECRET_PREFIX = 'whsec_';

@Injectable()
export class WebhookSubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
  ) {}

  async list(organizationId: string): Promise<PublicSubscription[]> {
    const rows = await this.prisma.webhookSubscription.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((row) => this.toPublic(row));
  }

  async getEntity(organizationId: string, id: string): Promise<WebhookSubscription> {
    const row = await this.prisma.webhookSubscription.findFirst({ where: { id, organizationId } });
    if (!row) {
      throw new NotFoundDomainError('Webhook subscription', id);
    }
    return row;
  }

  async get(organizationId: string, id: string): Promise<PublicSubscription> {
    return this.toPublic(await this.getEntity(organizationId, id));
  }

  async create(
    organizationId: string,
    principal: AuthPrincipal,
    dto: CreateWebhookSubscriptionDto,
  ) {
    await assertWebhookUrl(dto.url);
    const headers = this.checkHeaders(dto.headers ?? {});
    const secret = this.generateSecret();
    const row = await this.prisma.webhookSubscription.create({
      data: {
        organizationId,
        url: dto.url,
        events: [...new Set(dto.events)],
        description: dto.description,
        secretCiphertext: this.encryptBundle({ secret, headers }),
      },
    });
    await this.audit.recordFor(principal, {
      action: 'webhook_subscription.created',
      resourceType: 'webhook_subscription',
      resourceId: row.id,
      metadata: { events: row.events },
    });
    return { subscription: this.toPublic(row), secret };
  }

  async update(
    organizationId: string,
    principal: AuthPrincipal,
    id: string,
    dto: UpdateWebhookSubscriptionDto,
  ) {
    const existing = await this.getEntity(organizationId, id);
    if (dto.url) {
      await assertWebhookUrl(dto.url);
    }
    const data: Prisma.WebhookSubscriptionUpdateInput = {
      url: dto.url,
      events: dto.events ? [...new Set(dto.events)] : undefined,
      description: dto.description,
      isActive: dto.isActive,
    };
    if (dto.headers !== undefined) {
      const current = this.readBundle(existing);
      data.secretCiphertext = this.encryptBundle({
        secret: current.secret,
        headers: this.checkHeaders(dto.headers ?? {}),
      });
    }
    // Re-enabling resets the failure streak so the subscription is not disabled again at once.
    if (dto.isActive === true && !existing.isActive) {
      data.failureCount = 0;
      data.disabledAt = null;
    }
    const row = await this.prisma.webhookSubscription.update({ where: { id: existing.id }, data });
    await this.audit.recordFor(principal, {
      action: 'webhook_subscription.updated',
      resourceType: 'webhook_subscription',
      resourceId: id,
      metadata: { fields: Object.keys(dto) },
    });
    return this.toPublic(row);
  }

  async rotateSecret(organizationId: string, principal: AuthPrincipal, id: string) {
    const existing = await this.getEntity(organizationId, id);
    const secret = this.generateSecret();
    const row = await this.prisma.webhookSubscription.update({
      where: { id: existing.id },
      data: {
        secretCiphertext: this.encryptBundle({
          secret,
          headers: this.readBundle(existing).headers,
        }),
      },
    });
    await this.audit.recordFor(principal, {
      action: 'webhook_subscription.secret_rotated',
      resourceType: 'webhook_subscription',
      resourceId: id,
    });
    return { subscription: this.toPublic(row), secret };
  }

  async remove(organizationId: string, principal: AuthPrincipal, id: string): Promise<void> {
    const existing = await this.getEntity(organizationId, id);
    await this.prisma.webhookSubscription.delete({ where: { id: existing.id } });
    await this.audit.recordFor(principal, {
      action: 'webhook_subscription.deleted',
      resourceType: 'webhook_subscription',
      resourceId: id,
    });
  }

  decryptSecret(subscription: Pick<WebhookSubscription, 'secretCiphertext'>): string {
    return this.readBundle(subscription).secret;
  }

  readBundle(subscription: Pick<WebhookSubscription, 'secretCiphertext'>): WebhookSecretBundle {
    return decodeSecretBundle(this.encryption.decrypt(subscription.secretCiphertext));
  }

  toPublic(row: WebhookSubscription): PublicSubscription {
    const { secretCiphertext: _secret, ...rest } = row;
    return { ...rest, customHeaderNames: Object.keys(this.readBundle(row).headers) };
  }

  private encryptBundle(bundle: WebhookSecretBundle): string {
    return this.encryption.encrypt(encodeSecretBundle(bundle)).ciphertext;
  }

  private checkHeaders(headers: Record<string, string>): Record<string, string> {
    const errors = validateCustomHeaders(headers);
    if (errors.length > 0) {
      throw new ValidationDomainError('Custom headers are invalid', { errors });
    }
    return { ...headers };
  }

  private generateSecret(): string {
    return `${SECRET_PREFIX}${randomBytes(32).toString('base64url')}`;
  }
}
