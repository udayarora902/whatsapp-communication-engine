import { HttpStatus, Injectable } from '@nestjs/common';
import { Role } from '@prisma/client';
import { validate as isUuid } from 'uuid';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrincipalService } from '../auth/principal.service';
import { CreateRoleDto, UpdateRoleDto } from './dto/organizations.dto';

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly principals: PrincipalService,
  ) {}

  list(organizationId: string): Promise<Role[]> {
    return this.prisma.role.findMany({
      where: { organizationId },
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
    });
  }

  async resolve(organizationId: string, idOrKey: string): Promise<Role> {
    const role = isUuid(idOrKey)
      ? await this.prisma.role.findFirst({ where: { id: idOrKey, organizationId } })
      : await this.prisma.role.findUnique({
          where: { organizationId_key: { organizationId, key: idOrKey } },
        });
    if (!role) {
      throw new NotFoundDomainError('Role', idOrKey);
    }
    return role;
  }

  create(organizationId: string, dto: CreateRoleDto): Promise<Role> {
    return this.prisma.role.create({
      data: {
        organizationId,
        key: dto.key,
        name: dto.name,
        description: dto.description,
        permissions: dto.permissions,
      },
    });
  }

  async update(organizationId: string, roleId: string, dto: UpdateRoleDto): Promise<Role> {
    const role = await this.resolve(organizationId, roleId);
    if (role.isSystem && dto.permissions) {
      throw new DomainError(
        'SYSTEM_ROLE',
        'System role permissions cannot be changed',
        HttpStatus.CONFLICT,
      );
    }
    const updated = await this.prisma.role.update({
      where: { id: role.id },
      data: { name: dto.name, description: dto.description, permissions: dto.permissions },
    });
    await this.principals.invalidateOrganization(organizationId);
    return updated;
  }

  async remove(organizationId: string, roleId: string): Promise<void> {
    const role = await this.resolve(organizationId, roleId);
    if (role.isSystem) {
      throw new DomainError('SYSTEM_ROLE', 'System roles cannot be deleted', HttpStatus.CONFLICT);
    }
    const inUse = await this.prisma.organizationMember.count({ where: { roleId: role.id } });
    if (inUse > 0) {
      throw new DomainError(
        'ROLE_IN_USE',
        'Reassign members before deleting this role',
        HttpStatus.CONFLICT,
      );
    }
    await this.prisma.role.delete({ where: { id: role.id } });
  }
}
