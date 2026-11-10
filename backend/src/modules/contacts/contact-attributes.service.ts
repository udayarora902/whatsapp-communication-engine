import { Injectable } from '@nestjs/common';
import { AttributeType, ContactAttributeDefinition, Prisma } from '@prisma/client';
import {
  ConflictDomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { CacheService } from '../../infra/redis/cache.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  CreateAttributeDefinitionDto,
  UpdateAttributeDefinitionDto,
} from './dto/attribute-definitions.dto';

export interface AttributeValidationOptions {
  // Required attributes are only enforced when a full attribute set is written (create).
  enforceRequired?: boolean;
}

const DEFINITIONS_TTL_SECONDS = 60;

@Injectable()
export class ContactAttributesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  list(organizationId: string): Promise<ContactAttributeDefinition[]> {
    return this.prisma.contactAttributeDefinition.findMany({
      where: { organizationId },
      orderBy: { key: 'asc' },
      take: 500,
    });
  }

  listCached(organizationId: string): Promise<ContactAttributeDefinition[]> {
    return this.cache.remember(this.cacheKey(organizationId), DEFINITIONS_TTL_SECONDS, () =>
      this.list(organizationId),
    );
  }

  async getById(organizationId: string, id: string): Promise<ContactAttributeDefinition> {
    const definition = await this.prisma.contactAttributeDefinition.findFirst({
      where: { id, organizationId },
    });
    if (!definition) {
      throw new NotFoundDomainError('Attribute definition', id);
    }
    return definition;
  }

  async create(
    organizationId: string,
    dto: CreateAttributeDefinitionDto,
  ): Promise<ContactAttributeDefinition> {
    if (dto.type === AttributeType.ENUM && (!dto.options || dto.options.length === 0)) {
      throw new ValidationDomainError('ENUM attributes require options');
    }
    const existing = await this.prisma.contactAttributeDefinition.findFirst({
      where: { organizationId, key: dto.key },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictDomainError(`Attribute ${dto.key} already exists`, { key: dto.key });
    }
    const created = await this.prisma.contactAttributeDefinition.create({
      data: {
        organizationId,
        key: dto.key,
        label: dto.label,
        type: dto.type,
        options: dto.options ?? undefined,
        isRequired: dto.isRequired ?? false,
      },
    });
    await this.cache.forget(this.cacheKey(organizationId));
    return created;
  }

  async update(
    organizationId: string,
    id: string,
    dto: UpdateAttributeDefinitionDto,
  ): Promise<ContactAttributeDefinition> {
    const current = await this.getById(organizationId, id);
    if (current.type === AttributeType.ENUM && dto.options && dto.options.length === 0) {
      throw new ValidationDomainError('ENUM attributes require options');
    }
    const updated = await this.prisma.contactAttributeDefinition.update({
      where: { id: current.id },
      data: { label: dto.label, options: dto.options ?? undefined, isRequired: dto.isRequired },
    });
    await this.cache.forget(this.cacheKey(organizationId));
    return updated;
  }

  async remove(organizationId: string, id: string): Promise<void> {
    const current = await this.getById(organizationId, id);
    await this.prisma.contactAttributeDefinition.delete({ where: { id: current.id } });
    await this.cache.forget(this.cacheKey(organizationId));
  }

  // Attributes are free-form until the organization defines them. Once definitions exist each
  // defined key is type checked; unknown keys are still accepted so integrations can push data.
  async validateAttributes(
    organizationId: string,
    attributes: Record<string, unknown>,
    options: AttributeValidationOptions = {},
  ): Promise<Record<string, unknown>> {
    const definitions = await this.listCached(organizationId);
    return validateAttributesAgainst(definitions, attributes, options);
  }

  private cacheKey(organizationId: string): string {
    return `contact-attributes:${organizationId}`;
  }
}

export function validateAttributesAgainst(
  definitions: ContactAttributeDefinition[],
  attributes: Record<string, unknown>,
  options: AttributeValidationOptions = {},
): Record<string, unknown> {
  if (definitions.length === 0) {
    return attributes;
  }
  const errors: Record<string, string> = {};
  const byKey = new Map(definitions.map((d) => [d.key, d]));
  for (const [key, value] of Object.entries(attributes)) {
    const definition = byKey.get(key);
    if (!definition || value === null || value === undefined) {
      continue;
    }
    const problem = checkType(definition, value);
    if (problem) {
      errors[key] = problem;
    }
  }
  if (options.enforceRequired) {
    for (const definition of definitions) {
      if (definition.isRequired) {
        const value = attributes[definition.key];
        if (value === undefined || value === null || value === '') {
          errors[definition.key] = `${definition.label} is required`;
        }
      }
    }
  }
  if (Object.keys(errors).length > 0) {
    throw new ValidationDomainError('Contact attributes are invalid', { attributes: errors });
  }
  return attributes;
}

function checkType(definition: ContactAttributeDefinition, value: unknown): string | null {
  switch (definition.type) {
    case AttributeType.STRING:
      return typeof value === 'string' ? null : 'must be a string';
    case AttributeType.NUMBER:
      return typeof value === 'number' && Number.isFinite(value) ? null : 'must be a number';
    case AttributeType.BOOLEAN:
      return typeof value === 'boolean' ? null : 'must be a boolean';
    case AttributeType.DATE:
      return typeof value === 'string' && !Number.isNaN(Date.parse(value))
        ? null
        : 'must be an ISO 8601 date string';
    case AttributeType.ENUM: {
      const options = Array.isArray(definition.options) ? (definition.options as unknown[]) : [];
      return options.includes(value) ? null : `must be one of ${options.join(', ')}`;
    }
    case AttributeType.JSON:
      return null;
    default:
      return null;
  }
}

// Import rows arrive as text, so values are coerced to the defined type before validation.
export function coerceAttributeValue(
  definition: ContactAttributeDefinition | undefined,
  raw: string,
): unknown {
  const text = raw.trim();
  if (!definition) {
    return text;
  }
  switch (definition.type) {
    case AttributeType.NUMBER: {
      const parsed = Number(text);
      return Number.isFinite(parsed) && text.length > 0 ? parsed : text;
    }
    case AttributeType.BOOLEAN: {
      const lowered = text.toLowerCase();
      if (['true', 'yes', '1'].includes(lowered)) return true;
      if (['false', 'no', '0'].includes(lowered)) return false;
      return text;
    }
    case AttributeType.JSON: {
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return text;
      }
    }
    default:
      return text;
  }
}

export type AttributeJson = Prisma.InputJsonValue;
