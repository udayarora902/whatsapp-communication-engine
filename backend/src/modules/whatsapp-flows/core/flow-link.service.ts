import { HttpStatus, Injectable } from '@nestjs/common';
import { FlowStatus } from '@prisma/client';
import { DomainError, NotFoundDomainError } from '../../../common/errors/domain.errors';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { firstScreenId } from './flow-definition';
import { newFlowToken } from './flow-token';

export interface FlowSendTarget {
  rowId: string;
  metaFlowId: string;
  status: FlowStatus;
  firstScreen?: string;
}

// The part of the flows domain that messaging needs when sending: resolving a flow row to its
// Meta flow id and minting tokens. It lives in the core module so the worker can load it without
// the HTTP controllers.
@Injectable()
export class FlowLinkService {
  constructor(private readonly prisma: PrismaService) {}

  async resolveForSend(
    organizationId: string,
    channelId: string,
    flowId: string,
  ): Promise<FlowSendTarget> {
    const flow = await this.prisma.whatsAppFlow.findFirst({
      where: { id: flowId, organizationId },
      select: { id: true, channelId: true, metaFlowId: true, status: true, definition: true },
    });
    if (!flow) {
      throw new NotFoundDomainError('WhatsApp flow', flowId);
    }
    if (flow.channelId !== channelId) {
      throw flowError('FLOW_CHANNEL_MISMATCH', 'The flow belongs to a different channel', flowId);
    }
    if (!flow.metaFlowId) {
      throw flowError('FLOW_NOT_SYNCED', 'Sync the flow to Meta before sending it', flowId);
    }
    if (flow.status === FlowStatus.DEPRECATED) {
      throw flowError('FLOW_DEPRECATED', 'Deprecated flows cannot be sent', flowId);
    }
    return {
      rowId: flow.id,
      metaFlowId: flow.metaFlowId,
      status: flow.status,
      firstScreen: firstScreenId(flow.definition),
    };
  }

  // Template flow buttons reference the Meta flow id, so the row is found by that id.
  async findByMetaFlowId(
    organizationId: string,
    channelId: string,
    metaFlowId: string,
  ): Promise<{ id: string } | null> {
    return this.prisma.whatsAppFlow.findFirst({
      where: { organizationId, channelId, metaFlowId },
      select: { id: true },
    });
  }

  newToken(flowRowId: string): string {
    return newFlowToken(flowRowId);
  }
}

function flowError(code: string, message: string, flowId: string): DomainError {
  return new DomainError(code, message, HttpStatus.UNPROCESSABLE_ENTITY, { flowId });
}
