import { Injectable, Logger } from '@nestjs/common';
import { DataRequest, DataRequestStatus, DataRequestType } from '@prisma/client';
import { DomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { PrivacyErasureService } from './privacy-erasure.service';
import { PrivacyExportService } from './privacy-export.service';

// Error text stored on the request is visible to tenant admins, so only domain error messages
// (which are written for users) are kept verbatim.
function safeErrorMessage(error: unknown): string {
  if (error instanceof DomainError) {
    return error.message;
  }
  return `Processing failed (${error instanceof Error ? error.name : 'unknown error'})`;
}

// Executes a data request. Lives in the API module so tests and operators can run it inline;
// the worker processor is a thin BullMQ wrapper around it.
@Injectable()
export class PrivacyJobRunner {
  private readonly logger = new Logger(PrivacyJobRunner.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly exporter: PrivacyExportService,
    private readonly erasure: PrivacyErasureService,
  ) {}

  async run(
    organizationId: string,
    requestId: string,
    options: { finalAttempt: boolean } = { finalAttempt: true },
  ): Promise<DataRequest> {
    const request = await this.prisma.dataRequest.findFirst({
      where: { id: requestId, organizationId },
    });
    if (!request) {
      throw new NotFoundDomainError('Data request', requestId);
    }
    if (request.status === DataRequestStatus.COMPLETED || !request.contactId) {
      return request;
    }
    await this.prisma.dataRequest.updateMany({
      where: { id: requestId, organizationId },
      data: { status: DataRequestStatus.PROCESSING, error: null },
    });
    try {
      const data =
        request.type === DataRequestType.EXPORT
          ? await this.runExport(organizationId, request.contactId, requestId)
          : await this.runErasure(organizationId, request);
      return await this.prisma.dataRequest.update({
        where: { id: requestId },
        data: { ...data, status: DataRequestStatus.COMPLETED, completedAt: new Date() },
      });
    } catch (error) {
      this.logger.error(
        { requestId, type: request.type, err: (error as Error).name },
        'Data request failed',
      );
      // A missing contact never recovers, so it fails the request regardless of attempts left.
      const final = options.finalAttempt || error instanceof NotFoundDomainError;
      await this.prisma.dataRequest.updateMany({
        where: { id: requestId, organizationId },
        data: final
          ? { status: DataRequestStatus.FAILED, error: safeErrorMessage(error) }
          : { status: DataRequestStatus.PENDING, error: safeErrorMessage(error) },
      });
      throw error;
    }
  }

  private async runExport(organizationId: string, contactId: string, requestId: string) {
    const result = await this.exporter.buildArchive(organizationId, contactId, requestId);
    this.logger.log(
      { requestId, counts: result.counts, size: result.size },
      'Contact export built',
    );
    return { resultFileKey: result.fileKey };
  }

  private async runErasure(organizationId: string, request: DataRequest) {
    const result = await this.erasure.erase(organizationId, request.contactId as string, {
      requestId: request.id,
      requestedById: request.requestedById,
    });
    this.logger.log({ requestId: request.id, ...result }, 'Contact erasure finished');
    return {};
  }
}
