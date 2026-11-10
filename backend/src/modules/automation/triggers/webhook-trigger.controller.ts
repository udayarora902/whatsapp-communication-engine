import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RawBodyRequest } from '@nestjs/common';
import { WorkflowStatus } from '@prisma/client';
import { Request } from 'express';
import { Public } from '../../../common/decorators/public.decorator';
import { DomainError, NotFoundDomainError } from '../../../common/errors/domain.errors';
import { EncryptionService } from '../../../infra/crypto/encryption.service';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { WorkflowDefinition } from '../definition/workflow-definition.types';
import { WEBHOOK_SECRET_FIELD } from '../workflows.service';
import { ExecutionStarterService } from './execution-starter.service';
import { verifyWebhookRequest } from './webhook-signature';

// Public inbound endpoint. The workflow id is the only routing key, so authentication relies
// entirely on the per workflow secret: an HMAC signature of the raw body or a query token.
@ApiTags('automations')
@Controller('v1/automations/webhooks')
export class WebhookTriggerController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly starter: ExecutionStarterService,
  ) {}

  @Public()
  @Post(':workflowId')
  @HttpCode(HttpStatus.ACCEPTED)
  async receive(
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
    @Body() body: unknown,
    @Headers('x-signature') signature: string | undefined,
    @Query('token') token: string | undefined,
    @Req() request: RawBodyRequest<Request>,
  ): Promise<{ accepted: boolean; executionId: string | null }> {
    const workflow = await this.prisma.workflow.findFirst({
      where: {
        id: workflowId,
        triggerType: 'webhook',
        status: WorkflowStatus.ACTIVE,
        deletedAt: null,
      },
      select: {
        id: true,
        organizationId: true,
        triggerConfig: true,
        activeVersion: { select: { id: true, definition: true } },
      },
    });
    if (!workflow || !workflow.activeVersion) {
      throw new NotFoundDomainError('Webhook', workflowId);
    }
    const encrypted = (workflow.triggerConfig as Record<string, unknown>)[WEBHOOK_SECRET_FIELD];
    if (typeof encrypted !== 'string') {
      throw new DomainError(
        'WEBHOOK_NOT_CONFIGURED',
        'Webhook secret is missing',
        HttpStatus.FORBIDDEN,
      );
    }
    const secret = this.encryption.decrypt(encrypted);
    const rawBody = request.rawBody ?? Buffer.from(JSON.stringify(body ?? {}));
    if (!verifyWebhookRequest({ secret, rawBody, signatureHeader: signature, queryToken: token })) {
      throw new DomainError(
        'INVALID_SIGNATURE',
        'Webhook signature is invalid',
        HttpStatus.UNAUTHORIZED,
      );
    }
    const payload =
      typeof body === 'object' && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : { body };
    this.starter.assertPayloadSize(payload);
    const contactId = await this.starter.resolveContactId(workflow.organizationId, {
      contactId: typeof payload.contactId === 'string' ? payload.contactId : undefined,
      phoneE164: typeof payload.phoneE164 === 'string' ? payload.phoneE164 : undefined,
    });
    const definition = workflow.activeVersion.definition as unknown as WorkflowDefinition;
    const result = await this.starter.start({
      organizationId: workflow.organizationId,
      workflowId: workflow.id,
      versionId: workflow.activeVersion.id,
      entryNodeId: definition.entryNodeId,
      contactId,
      triggerEvent: { name: 'webhook', occurredAt: new Date().toISOString(), payload },
      dedupeKey:
        typeof payload.dedupeKey === 'string'
          ? `${workflow.id}:webhook:${payload.dedupeKey}`
          : null,
    });
    return { accepted: true, executionId: result?.id ?? null };
  }
}
