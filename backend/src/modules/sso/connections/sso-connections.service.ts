import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, SsoConnection } from '@prisma/client';
import { EncryptionService } from '../../../infra/crypto/encryption.service';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { NotFoundDomainError } from '../../../common/errors/domain.errors';
import { SsoDirectoryService } from '../directory/sso-directory.service';
import { CreateSsoConnectionDto, UpdateSsoConnectionDto } from '../dto/sso-connections.dto';
import { decodeConfig, encodeConfig, SsoConfig } from '../sso-config';
import { ssoErrors } from '../sso.errors';
import { SsoUrls } from '../sso-urls';
import { applyUpdate, buildConfig, normalizeDomains, toView } from './connection-config';

const MAX_CONNECTIONS_PER_ORGANIZATION = 5;

export type SsoConnectionView = ReturnType<typeof toView>;

@Injectable()
export class SsoConnectionsService {
  private readonly testEnv: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly directory: SsoDirectoryService,
    private readonly urls: SsoUrls,
    config: ConfigService,
  ) {
    this.testEnv = config.get<string>('env') === 'test';
  }

  async list(organizationId: string): Promise<SsoConnectionView[]> {
    const rows = await this.prisma.ssoConnection.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'asc' },
      take: MAX_CONNECTIONS_PER_ORGANIZATION * 2,
    });
    return rows.map((row) => this.view(row));
  }

  async get(organizationId: string, id: string): Promise<SsoConnectionView> {
    return this.view(await this.require(organizationId, id));
  }

  async create(organizationId: string, dto: CreateSsoConnectionDto): Promise<SsoConnectionView> {
    const count = await this.prisma.ssoConnection.count({ where: { organizationId } });
    if (count >= MAX_CONNECTIONS_PER_ORGANIZATION) {
      throw ssoErrors.configInvalid('An organization can have at most five SSO connections');
    }
    if (dto.enforced) {
      throw ssoErrors.domainUnverified();
    }
    const domains = normalizeDomains(dto.domains);
    const isActive = dto.isActive ?? true;
    if (isActive) {
      await this.assertDomainsFree(domains);
    }
    const defaultRoleKey = await this.assertRoleKey(
      organizationId,
      dto.defaultRoleKey ?? 'read_only',
    );
    await this.assertBreakGlass(organizationId, dto.breakGlassUserIds ?? []);
    const config = buildConfig(dto, domains, this.testEnv);
    const row = await this.prisma.ssoConnection.create({
      data: {
        organizationId,
        protocol: dto.protocol,
        name: dto.name,
        domains,
        configCiphertext: encodeConfig(this.encryption, config),
        defaultRoleKey,
        autoProvision: dto.autoProvision ?? true,
        enforced: false,
        isActive,
      },
    });
    return this.view(row);
  }

  async update(
    organizationId: string,
    id: string,
    dto: UpdateSsoConnectionDto,
  ): Promise<SsoConnectionView> {
    const row = await this.require(organizationId, id);
    const domains = dto.domains ? normalizeDomains(dto.domains) : null;
    const config = applyUpdate(decodeConfig(this.encryption, row), dto, domains, this.testEnv);
    const isActive = dto.isActive ?? row.isActive;
    const enforced = dto.enforced ?? row.enforced;
    if (isActive) {
      await this.assertDomainsFree(domains ?? row.domains, row.id);
    }
    if (enforced && config.verifiedDomains.length === 0) {
      throw ssoErrors.domainUnverified();
    }
    if (dto.breakGlassUserIds) {
      await this.assertBreakGlass(organizationId, dto.breakGlassUserIds);
    }
    const data: Prisma.SsoConnectionUpdateInput = {
      name: dto.name,
      domains: domains ?? undefined,
      autoProvision: dto.autoProvision,
      enforced,
      isActive,
      configCiphertext: encodeConfig(this.encryption, config),
      defaultRoleKey: dto.defaultRoleKey
        ? await this.assertRoleKey(organizationId, dto.defaultRoleKey)
        : undefined,
    };
    return this.view(await this.prisma.ssoConnection.update({ where: { id: row.id }, data }));
  }

  async remove(organizationId: string, id: string): Promise<void> {
    const row = await this.require(organizationId, id);
    await this.prisma.ssoConnection.delete({ where: { id: row.id } });
  }

  async markDomainVerified(row: SsoConnection, config: SsoConfig, domain: string) {
    await this.assertDomainsFree([domain], row.id);
    const next: SsoConfig = {
      ...config,
      verifiedDomains: [...new Set([...config.verifiedDomains, domain])],
    };
    const updated = await this.prisma.ssoConnection.update({
      where: { id: row.id },
      data: { configCiphertext: encodeConfig(this.encryption, next) },
    });
    return this.view(updated);
  }

  async require(organizationId: string, id: string): Promise<SsoConnection> {
    const row = await this.prisma.ssoConnection.findFirst({ where: { id, organizationId } });
    if (!row) {
      throw new NotFoundDomainError('SSO connection', id);
    }
    return row;
  }

  decode(row: SsoConnection): SsoConfig {
    return decodeConfig(this.encryption, row);
  }

  private view(row: SsoConnection): SsoConnectionView {
    return toView(row, decodeConfig(this.encryption, row), this.urls);
  }

  private async assertDomainsFree(domains: string[], excludeId?: string): Promise<void> {
    const taken = await this.directory.findDomainConflicts(domains, excludeId);
    if (taken.length > 0) {
      throw ssoErrors.domainTaken(taken);
    }
  }

  // Provisioned users get this role; the owner role is never handed out by an identity provider.
  private async assertRoleKey(organizationId: string, key: string): Promise<string> {
    const role = await this.prisma.role.findUnique({
      where: { organizationId_key: { organizationId, key } },
      select: { key: true },
    });
    if (!role || key === 'owner') {
      throw ssoErrors.configInvalid('defaultRoleKey must name an existing role other than owner');
    }
    return role.key;
  }

  private async assertBreakGlass(organizationId: string, userIds: string[]): Promise<void> {
    if (userIds.length === 0) {
      return;
    }
    const members = await this.prisma.organizationMember.count({
      where: { organizationId, userId: { in: userIds }, status: 'ACTIVE' },
    });
    if (members !== new Set(userIds).size) {
      throw ssoErrors.configInvalid('Break glass users must be active members of the organization');
    }
  }
}
