import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { DataRequest, DataRequestStatus, DataRequestType, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { Paginated, paginate } from '../../common/dto/pagination.dto';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { defaultJobOptions } from '../../infra/queue/job-options';
import { QUEUES } from '../../infra/queue/queue-names';
import { StorageService } from '../../infra/storage/storage.service';
import { AuditService } from '../audit/audit.service';
import { ListPrivacyRequestsQueryDto, PrivacyRequestView } from './dto/privacy.dto';
import {
  EXPORT_URL_TTL_SECONDS,
  PRIVACY_JOB_ATTEMPTS,
  PRIVACY_JOBS,
  PrivacyJobData,
  privacyJobId,
} from './privacy.constants';

const OPEN_STATUSES = [DataRequestStatus.PENDING, DataRequestStatus.PROCESSING];

export function toView(request: DataRequest): PrivacyRequestView {
  return {
    id: request.id,
    type: request.type,
    status: request.status,
    contactId: request.contactId,
    requestedById: request.requestedById,
    error: request.error,
    hasResult: Boolean(request.resultFileKey),
    createdAt: request.createdAt,
    completedAt: request.completedAt,
  };
}

@Injectable()
export class PrivacyRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    @InjectQueue(QUEUES.PRIVACY) private readonly queue: Queue<PrivacyJobData>,
  ) {}

  async requestExport(principal: AuthPrincipal, organizationId: string, contactId: string) {
    await this.findContact(organizationId, contactId);
    return this.openOrCreate(principal, organizationId, contactId, DataRequestType.EXPORT);
  }

  // Erasing an already erased contact returns the original request instead of creating work.
  async requestErasure(principal: AuthPrincipal, organizationId: string, contactId: string) {
    const contact = await this.findContact(organizationId, contactId);
    if (contact.erasedAt) {
      const previous = await this.prisma.dataRequest.findFirst({
        where: {
          organizationId,
          contactId,
          type: DataRequestType.ERASURE,
          status: DataRequestStatus.COMPLETED,
        },
        orderBy: { createdAt: 'desc' },
      });
      if (previous) {
        return toView(previous);
      }
      const record = await this.prisma.dataRequest.create({
        data: {
          organizationId,
          contactId,
          type: DataRequestType.ERASURE,
          status: DataRequestStatus.COMPLETED,
          requestedById: principal.userId ?? null,
          completedAt: contact.erasedAt,
        },
      });
      return toView(record);
    }
    return this.openOrCreate(principal, organizationId, contactId, DataRequestType.ERASURE);
  }

  async list(
    organizationId: string,
    query: ListPrivacyRequestsQueryDto,
  ): Promise<Paginated<PrivacyRequestView>> {
    const where: Prisma.DataRequestWhereInput = {
      organizationId,
      type: query.type,
      status: query.status,
      contactId: query.contactId,
    };
    const [items, total] = await Promise.all([
      this.prisma.dataRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.dataRequest.count({ where }),
    ]);
    return paginate(items.map(toView), total, query);
  }

  async get(organizationId: string, id: string): Promise<PrivacyRequestView> {
    const request = await this.prisma.dataRequest.findFirst({ where: { id, organizationId } });
    if (!request) {
      throw new NotFoundDomainError('Data request', id);
    }
    const view = toView(request);
    if (request.status === DataRequestStatus.COMPLETED && request.resultFileKey) {
      this.storage.assertTenantKey(organizationId, request.resultFileKey);
      view.downloadUrl = await this.storage.getSignedUrl(
        request.resultFileKey,
        EXPORT_URL_TTL_SECONDS,
      );
      view.downloadExpiresAt = new Date(Date.now() + EXPORT_URL_TTL_SECONDS * 1000).toISOString();
    }
    return view;
  }

  private async findContact(organizationId: string, contactId: string) {
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId },
      select: { id: true, erasedAt: true },
    });
    if (!contact) {
      throw new NotFoundDomainError('Contact', contactId);
    }
    return contact;
  }

  // An open request of the same type is reused so double clicks and client retries do not queue
  // duplicate work.
  private async openOrCreate(
    principal: AuthPrincipal,
    organizationId: string,
    contactId: string,
    type: DataRequestType,
  ): Promise<PrivacyRequestView> {
    const open = await this.prisma.dataRequest.findFirst({
      where: { organizationId, contactId, type, status: { in: OPEN_STATUSES } },
      orderBy: { createdAt: 'desc' },
    });
    if (open) {
      await this.enqueue(open);
      return toView(open);
    }
    const record = await this.prisma.dataRequest.create({
      data: { organizationId, contactId, type, requestedById: principal.userId ?? null },
    });
    await this.enqueue(record);
    await this.audit.recordFor(principal, {
      action:
        type === DataRequestType.EXPORT ? 'privacy.export.requested' : 'privacy.erasure.requested',
      resourceType: 'contact',
      resourceId: contactId,
      metadata: { requestId: record.id },
    });
    return toView(record);
  }

  // Deterministic job ids make re-enqueueing an open request a no-op while its job still exists.
  private async enqueue(request: DataRequest): Promise<void> {
    const name = request.type === DataRequestType.EXPORT ? PRIVACY_JOBS.EXPORT : PRIVACY_JOBS.ERASE;
    await this.queue.add(
      name,
      { organizationId: request.organizationId, requestId: request.id },
      {
        ...defaultJobOptions,
        attempts: PRIVACY_JOB_ATTEMPTS,
        jobId: privacyJobId(request.id, name),
      },
    );
  }
}
