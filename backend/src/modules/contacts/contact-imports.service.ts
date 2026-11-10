import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { ContactImport, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Paginated, paginate } from '../../common/dto/pagination.dto';
import { NotFoundDomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { tenantJobId } from '../../infra/queue/job-options';
import { QUEUES } from '../../infra/queue/queue-names';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { StorageService } from '../../infra/storage/storage.service';
import {
  ImportMappingDto,
  IMPORT_MAX_FILE_BYTES,
  ListImportsQueryDto,
  UploadedCsvFile,
} from './dto/imports.dto';
import { describeMappingProblems } from './import/import-row-mapper';

export interface ContactImportJobData {
  importId: string;
  organizationId: string;
}

const ACCEPTED_MIME = new Set([
  'text/csv',
  'application/vnd.ms-excel',
  'text/plain',
  'application/csv',
  'application/octet-stream',
]);

@Injectable()
export class ContactImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    @InjectQueue(QUEUES.CONTACT_IMPORT) private readonly queue: Queue<ContactImportJobData>,
  ) {}

  async parseMapping(raw: unknown): Promise<ImportMappingDto> {
    if (typeof raw !== 'string' || raw.length === 0) {
      throw new ValidationDomainError('mapping is required as a JSON string field');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new ValidationDomainError('mapping is not valid JSON');
    }
    const dto = plainToInstance(ImportMappingDto, parsed);
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length > 0) {
      throw new ValidationDomainError('mapping is invalid', {
        mapping: errors.map((e) => ({ property: e.property, constraints: e.constraints })),
      });
    }
    const problems = describeMappingProblems(dto);
    if (problems.length > 0) {
      throw new ValidationDomainError('mapping is invalid', { mapping: problems });
    }
    return dto;
  }

  async create(
    organizationId: string,
    createdById: string | undefined,
    file: UploadedCsvFile | undefined,
    mapping: ImportMappingDto,
  ): Promise<ContactImport> {
    if (!file || !file.buffer || file.size === 0) {
      throw new ValidationDomainError('A CSV file is required in the file field');
    }
    if (file.size > IMPORT_MAX_FILE_BYTES) {
      throw new ValidationDomainError('CSV file exceeds the 20 MB limit');
    }
    const mime = file.mimetype.split(';')[0].trim().toLowerCase();
    if (!ACCEPTED_MIME.has(mime) && !file.originalname.toLowerCase().endsWith('.csv')) {
      throw new ValidationDomainError('Only CSV files are accepted', { mimetype: file.mimetype });
    }
    const fileKey = this.storage.buildKey(
      organizationId,
      'contact-imports',
      file.originalname || 'import.csv',
    );
    await this.storage.put(fileKey, file.buffer, 'text/csv');
    const record = await this.prisma.contactImport.create({
      data: {
        organizationId,
        fileKey,
        mapping: mapping as unknown as Prisma.InputJsonValue,
        createdById: createdById ?? null,
      },
    });
    await this.queue.add(
      'import',
      { importId: record.id, organizationId },
      { jobId: tenantJobId(organizationId, 'contact-import', record.id), attempts: 3 },
    );
    return record;
  }

  async list(
    organizationId: string,
    query: ListImportsQueryDto,
  ): Promise<Paginated<ContactImport>> {
    const where = { organizationId };
    const [items, total] = await Promise.all([
      this.prisma.contactImport.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.contactImport.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async getById(organizationId: string, importId: string): Promise<ContactImport> {
    const record = await this.prisma.contactImport.findFirst({
      where: { id: importId, organizationId },
    });
    if (!record) {
      throw new NotFoundDomainError('Contact import', importId);
    }
    return record;
  }
}
