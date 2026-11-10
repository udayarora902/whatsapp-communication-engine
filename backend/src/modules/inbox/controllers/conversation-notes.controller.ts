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
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { ConversationLabelsDto } from '../dto/conversations.dto';
import { NoteBodyDto } from '../dto/notes.dto';
import { LabelsService } from '../labels.service';
import { NotesService } from '../notes.service';

@ApiTags('inbox')
@ApiBearerAuth()
@Controller('v1/conversations/:id/notes')
@RequirePermissions(PERMISSIONS.INBOX_WRITE)
export class ConversationNotesController {
  constructor(private readonly notes: NotesService) {}

  @Get()
  list(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notes.list(organizationId, id, principal);
  }

  @Post()
  create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoteBodyDto,
  ) {
    return this.notes.create(organizationId, id, dto.body, principal);
  }

  @Patch(':noteId')
  update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('noteId', ParseUUIDPipe) noteId: string,
    @Body() dto: NoteBodyDto,
  ) {
    return this.notes.update(organizationId, id, noteId, dto.body, principal);
  }

  @Delete(':noteId')
  @HttpCode(204)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('noteId', ParseUUIDPipe) noteId: string,
  ): Promise<void> {
    await this.notes.remove(organizationId, id, noteId, principal);
  }
}

@ApiTags('inbox')
@ApiBearerAuth()
@Controller('v1/conversations/:id/labels')
@RequirePermissions(PERMISSIONS.INBOX_WRITE)
export class ConversationLabelsController {
  constructor(private readonly labels: LabelsService) {}

  @Post()
  @HttpCode(200)
  add(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConversationLabelsDto,
  ) {
    return this.labels.addToConversation(organizationId, id, dto.labelIds, principal);
  }

  @Delete()
  @HttpCode(200)
  remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConversationLabelsDto,
  ) {
    return this.labels.removeFromConversation(organizationId, id, dto.labelIds, principal);
  }
}
