import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { CurrentOrganizationId } from '../../../common/decorators/current-principal.decorator';
import { AllowApiKey, RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { AssignTagsDto, CreateTagDto, UpdateTagDto } from '../dto/tags.dto';
import { TagsService } from '../tags.service';

@ApiTags('tags')
@ApiBearerAuth()
@Controller('v1/tags')
export class TagsController {
  constructor(private readonly tags: TagsService) {}

  @Get()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CONTACTS_READ)
  list(@CurrentOrganizationId() organizationId: string) {
    return this.tags.list(organizationId);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  create(@CurrentOrganizationId() organizationId: string, @Body() dto: CreateTagDto) {
    return this.tags.create(organizationId, dto);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTagDto,
  ) {
    return this.tags.update(organizationId, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.tags.remove(organizationId, id);
  }
}

@ApiTags('contacts')
@ApiBearerAuth()
@ApiSecurity('api-key')
@Controller('v1/contacts/:id/tags')
export class ContactTagsController {
  constructor(private readonly tags: TagsService) {}

  @Get()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CONTACTS_READ)
  list(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.tags.listForContact(organizationId, id);
  }

  @Post()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  assign(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignTagsDto,
  ) {
    return this.tags.assign(organizationId, id, dto);
  }

  @Delete(':tagId')
  @HttpCode(204)
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  async unassign(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('tagId', ParseUUIDPipe) tagId: string,
  ): Promise<void> {
    await this.tags.unassign(organizationId, id, tagId);
  }
}
