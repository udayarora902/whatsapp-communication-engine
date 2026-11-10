import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { KnowledgeSource, KnowledgeSourceType, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { paginate, Paginated } from '../../common/dto/pagination.dto';
import {
  DomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { QUEUES } from '../../infra/queue/queue-names';
import { StorageService } from '../../infra/storage/storage.service';
import {
  CreateKnowledgeSourceDto,
  ListKnowledgeSourcesQueryDto,
  UpdateKnowledgeSourceDto,
} from './dto/knowledge-sources.dto';
import { serializeFaq } from './indexing/content-loader.service';
import { DOCX_MIME_TYPE, PDF_MIME_TYPE } from './indexing/document-extractor';
import { KnowledgeIndexJobData } from './knowledge-base.contracts';

export interface UploadedFileLike {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const CHUNK_PREVIEW_COUNT = 5;
const CHUNK_PREVIEW_CHARS = 300;

const EXPECTED_MIME: Record<'PDF' | 'DOCX', string> = { PDF: PDF_MIME_TYPE, DOCX: DOCX_MIME_TYPE };

@Injectable()
export class KnowledgeSourcesService {
  private readonly logger = new Logger(KnowledgeSourcesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    @InjectQueue(QUEUES.KNOWLEDGE_INDEX) private readonly indexQueue: Queue<KnowledgeIndexJobData>,
  ) {}

  async list(
    organizationId: string,
    query: ListKnowledgeSourcesQueryDto,
  ): Promise<Paginated<KnowledgeSource>> {
    const where: Prisma.KnowledgeSourceWhereInput = {
      organizationId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.knowledgeSource.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.knowledgeSource.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async getById(organizationId: string, id: string): Promise<KnowledgeSource> {
    const source = await this.prisma.knowledgeSource.findFirst({ where: { id, organizationId } });
    if (!source) {
      throw new NotFoundDomainError('Knowledge source', id);
    }
    return source;
  }

  async getWithPreview(organizationId: string, id: string) {
    const source = await this.getById(organizationId, id);
    const chunks = await this.prisma.knowledgeChunk.findMany({
      where: { sourceId: id, organizationId },
      orderBy: { index: 'asc' },
      take: CHUNK_PREVIEW_COUNT,
      select: { id: true, index: true, tokenCount: true, content: true, embeddingModel: true },
    });
    return {
      ...source,
      chunkPreview: chunks.map((c) => ({ ...c, content: c.content.slice(0, CHUNK_PREVIEW_CHARS) })),
    };
  }

  async create(organizationId: string, dto: CreateKnowledgeSourceDto): Promise<KnowledgeSource> {
    const content = dto.type === 'FAQ' ? serializeFaq(dto.faq ?? []) : dto.content;
    const source = await this.prisma.knowledgeSource.create({
      data: {
        organizationId,
        name: dto.name,
        type: dto.type as KnowledgeSourceType,
        content: dto.type === 'URL' ? null : content,
        url: dto.type === 'URL' ? dto.url : null,
        mimeType:
          dto.type === 'MARKDOWN' ? 'text/markdown' : dto.type === 'URL' ? null : 'text/plain',
        metadata: (dto.metadata ?? {}) as Prisma.InputJsonValue,
      },
    });
    await this.enqueueIndex(source);
    return source;
  }

  async createFromUpload(
    organizationId: string,
    input: { name: string; type: 'PDF' | 'DOCX' },
    file: UploadedFileLike | undefined,
  ): Promise<KnowledgeSource> {
    if (!file) {
      throw new ValidationDomainError('A file field named "file" is required');
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new DomainError(
        'FILE_TOO_LARGE',
        'Uploads are limited to 10 MB',
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    }
    const expected = EXPECTED_MIME[input.type];
    if (file.mimetype !== expected && file.mimetype !== 'application/octet-stream') {
      throw new ValidationDomainError(`Expected a ${input.type} file`, { received: file.mimetype });
    }
    const key = this.storage.buildKey(organizationId, 'knowledge', file.originalname);
    await this.storage.put(key, file.buffer, expected);
    const source = await this.prisma.knowledgeSource.create({
      data: {
        organizationId,
        name: input.name,
        type: input.type,
        fileKey: key,
        mimeType: expected,
        metadata: { originalName: file.originalname, size: file.size },
      },
    });
    await this.enqueueIndex(source);
    return source;
  }

  async update(
    organizationId: string,
    id: string,
    dto: UpdateKnowledgeSourceDto,
  ): Promise<KnowledgeSource> {
    const source = await this.getById(organizationId, id);
    const data: Prisma.KnowledgeSourceUpdateInput = {};
    let contentChanged = false;
    if (dto.name !== undefined) {
      data.name = dto.name;
    }
    if (dto.metadata !== undefined) {
      data.metadata = dto.metadata as Prisma.InputJsonValue;
    }
    if (dto.content !== undefined) {
      this.assertType(source, ['TEXT', 'MARKDOWN'], 'content');
      data.content = dto.content;
      contentChanged = true;
    }
    if (dto.faq !== undefined) {
      this.assertType(source, ['FAQ'], 'faq');
      data.content = serializeFaq(dto.faq);
      contentChanged = true;
    }
    if (dto.url !== undefined) {
      this.assertType(source, ['URL'], 'url');
      data.url = dto.url;
      contentChanged = true;
    }
    if (contentChanged) {
      data.status = 'PENDING';
      data.error = null;
    }
    const updated = await this.prisma.knowledgeSource.update({ where: { id: source.id }, data });
    if (contentChanged) {
      await this.enqueueIndex(updated);
    }
    return updated;
  }

  async reindex(organizationId: string, id: string): Promise<KnowledgeSource> {
    const source = await this.getById(organizationId, id);
    const updated = await this.prisma.knowledgeSource.update({
      where: { id: source.id },
      data: { status: 'PENDING', error: null },
    });
    await this.enqueueIndex(updated);
    return updated;
  }

  async remove(organizationId: string, id: string): Promise<void> {
    const source = await this.getById(organizationId, id);
    await this.indexQueue.remove(source.id).catch(() => undefined);
    // Chunks cascade through the foreign key.
    await this.prisma.knowledgeSource.delete({ where: { id: source.id } });
    if (source.fileKey) {
      await this.storage.delete(source.fileKey).catch((error: unknown) => {
        this.logger.warn(
          { sourceId: source.id, reason: String(error) },
          'Failed to delete knowledge file',
        );
      });
    }
  }

  // Job ids equal the source id so repeated enqueues collapse; a finished job with the same id
  // is removed first, otherwise BullMQ would silently ignore the reindex.
  private async enqueueIndex(source: KnowledgeSource): Promise<void> {
    await this.indexQueue.remove(source.id).catch(() => undefined);
    await this.indexQueue.add(
      'index',
      { organizationId: source.organizationId, sourceId: source.id },
      { jobId: source.id, attempts: 2 },
    );
  }

  private assertType(source: KnowledgeSource, types: KnowledgeSourceType[], field: string): void {
    if (!types.includes(source.type)) {
      throw new ValidationDomainError(`Field "${field}" cannot be set on a ${source.type} source`);
    }
  }
}
