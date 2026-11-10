import { Injectable } from '@nestjs/common';
import { AiAgentTool, Prisma } from '@prisma/client';
import {
  ConflictDomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { EncryptionService } from '../../infra/crypto/encryption.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CreateAiAgentToolDto, UpdateAiAgentToolDto } from './dto/ai-agent-tools.dto';
import { isJsonSchemaLite } from './tools/json-schema-lite';
import { TOOL_CATALOG, ToolCatalogEntry, getCatalogEntry } from './tools/tool-catalog';

export type PublicAgentTool = Omit<AiAgentTool, 'config'> & {
  config: Record<string, unknown>;
  hasSecrets: boolean;
};

@Injectable()
export class AiAgentToolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
  ) {}

  catalog() {
    return Object.values(TOOL_CATALOG).map((entry) => ({
      key: entry.key,
      description: entry.description,
      inputSchema: entry.inputSchema,
      requiredPermissions: entry.requiredPermissions,
      requiresConversation: entry.requiresConversation,
      configKeys: entry.configKeys,
      implicit: entry.key === 'search_knowledge',
    }));
  }

  async list(organizationId: string, agentId: string): Promise<PublicAgentTool[]> {
    await this.assertAgent(organizationId, agentId);
    const rows = await this.prisma.aiAgentTool.findMany({
      where: { agentId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => this.toPublic(row));
  }

  async create(
    organizationId: string,
    agentId: string,
    dto: CreateAiAgentToolDto,
  ): Promise<PublicAgentTool> {
    await this.assertAgent(organizationId, agentId);
    const entry = getCatalogEntry(dto.toolKey);
    if (!entry) {
      throw new ValidationDomainError(`Unknown tool ${dto.toolKey}`);
    }
    const inputSchema = this.resolveSchema(entry, dto.inputSchema);
    try {
      const row = await this.prisma.aiAgentTool.create({
        data: {
          agentId,
          toolKey: entry.key,
          name: entry.key,
          description: dto.description ?? entry.description,
          inputSchema: inputSchema as unknown as Prisma.InputJsonValue,
          config: this.prepareConfig(entry, dto.config ?? {}, {}),
          permissions: dto.permissions ?? entry.requiredPermissions,
          isEnabled: dto.isEnabled ?? true,
        },
      });
      return this.toPublic(row);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictDomainError(`Tool ${entry.key} is already attached to this agent`);
      }
      throw error;
    }
  }

  async update(
    organizationId: string,
    agentId: string,
    toolId: string,
    dto: UpdateAiAgentToolDto,
  ): Promise<PublicAgentTool> {
    const row = await this.getRow(organizationId, agentId, toolId);
    const entry = getCatalogEntry(row.toolKey) as ToolCatalogEntry;
    const data: Prisma.AiAgentToolUpdateInput = {
      description: dto.description,
      permissions: dto.permissions,
      isEnabled: dto.isEnabled,
    };
    if (dto.inputSchema) {
      data.inputSchema = this.resolveSchema(
        entry,
        dto.inputSchema,
      ) as unknown as Prisma.InputJsonValue;
    }
    if (dto.config) {
      data.config = this.prepareConfig(entry, dto.config, this.obj(row.config));
    }
    return this.toPublic(await this.prisma.aiAgentTool.update({ where: { id: row.id }, data }));
  }

  async remove(organizationId: string, agentId: string, toolId: string): Promise<void> {
    const row = await this.getRow(organizationId, agentId, toolId);
    await this.prisma.aiAgentTool.delete({ where: { id: row.id } });
  }

  private async assertAgent(organizationId: string, agentId: string): Promise<void> {
    const agent = await this.prisma.aiAgent.findFirst({
      where: { id: agentId, organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!agent) {
      throw new NotFoundDomainError('AI agent', agentId);
    }
  }

  private async getRow(
    organizationId: string,
    agentId: string,
    toolId: string,
  ): Promise<AiAgentTool> {
    const row = await this.prisma.aiAgentTool.findFirst({
      where: { id: toolId, agentId, agent: { organizationId, deletedAt: null } },
    });
    if (!row) {
      throw new NotFoundDomainError('AI agent tool', toolId);
    }
    return row;
  }

  private resolveSchema(entry: ToolCatalogEntry, override: Record<string, unknown> | undefined) {
    if (!override) {
      return entry.inputSchema;
    }
    if (!isJsonSchemaLite(override)) {
      throw new ValidationDomainError('inputSchema must use the supported JSON schema subset');
    }
    return override;
  }

  // Plain secrets submitted in config.secrets are encrypted into secretCiphertext and never
  // stored or returned in clear text. Unknown config keys are rejected.
  private prepareConfig(
    entry: ToolCatalogEntry,
    config: Record<string, unknown>,
    existing: Record<string, unknown>,
  ): Prisma.InputJsonValue {
    const unknown = Object.keys(config).filter((k) => !entry.configKeys.includes(k));
    if (unknown.length > 0) {
      throw new ValidationDomainError(
        `Unsupported config keys for ${entry.key}: ${unknown.join(', ')}`,
      );
    }
    const { secrets, secretCiphertext: _ignored, ...rest } = config;
    const next: Record<string, unknown> = { ...existing, ...rest };
    if (secrets !== undefined) {
      if (typeof secrets !== 'object' || secrets === null || Array.isArray(secrets)) {
        throw new ValidationDomainError('config.secrets must be an object of strings');
      }
      const values = Object.values(secrets as Record<string, unknown>);
      if (!values.every((v) => typeof v === 'string')) {
        throw new ValidationDomainError('config.secrets must be an object of strings');
      }
      next.secretCiphertext = this.encryption.encryptJson(secrets).ciphertext;
      next.secretKeys = Object.keys(secrets as Record<string, unknown>);
    }
    for (const key of ['urlTemplate']) {
      const value = next[key];
      if (value !== undefined && (typeof value !== 'string' || !/^https?:\/\//i.test(value))) {
        throw new ValidationDomainError(`config.${key} must be an http or https url template`);
      }
    }
    return next as Prisma.InputJsonValue;
  }

  private toPublic(row: AiAgentTool): PublicAgentTool {
    const { secretCiphertext, ...config } = this.obj(row.config);
    return { ...row, config, hasSecrets: typeof secretCiphertext === 'string' };
  }

  private obj(value: Prisma.JsonValue): Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }
}
