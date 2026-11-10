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
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { CreateNoteDto, UpdateNoteDto } from '../dto/notes.dto';
import { NotesService } from '../notes.service';

@ApiTags('contacts')
@ApiBearerAuth()
@Controller('v1/contacts/:id/notes')
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CONTACTS_READ)
  list(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.notes.list(organizationId, id, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateNoteDto,
  ) {
    return this.notes.create(organizationId, id, principal.userId, dto.body);
  }

  @Patch(':noteId')
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('noteId', ParseUUIDPipe) noteId: string,
    @Body() dto: UpdateNoteDto,
  ) {
    return this.notes.update(organizationId, id, noteId, principal, dto.body);
  }

  @Delete(':noteId')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.CONTACTS_WRITE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('noteId', ParseUUIDPipe) noteId: string,
  ): Promise<void> {
    await this.notes.remove(organizationId, id, noteId, principal);
  }
}
