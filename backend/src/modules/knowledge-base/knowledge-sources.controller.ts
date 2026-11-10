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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { CurrentOrganizationId } from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import {
  CreateKnowledgeSourceDto,
  ListKnowledgeSourcesQueryDto,
  SearchKnowledgeDto,
  UpdateKnowledgeSourceDto,
  UploadKnowledgeSourceDto,
} from './dto/knowledge-sources.dto';
import {
  KnowledgeSourcesService,
  MAX_UPLOAD_BYTES,
  UploadedFileLike,
} from './knowledge-sources.service';
import { RetrievalService } from './retrieval/retrieval.service';

@ApiTags('knowledge')
@ApiBearerAuth()
@Controller('v1/knowledge/sources')
export class KnowledgeSourcesController {
  constructor(
    private readonly sources: KnowledgeSourcesService,
    private readonly retrieval: RetrievalService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.AI_AGENTS_READ)
  list(
    @CurrentOrganizationId() organizationId: string,
    @Query() query: ListKnowledgeSourcesQueryDto,
  ) {
    return this.sources.list(organizationId, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.KNOWLEDGE_MANAGE)
  create(@CurrentOrganizationId() organizationId: string, @Body() dto: CreateKnowledgeSourceDto) {
    return this.sources.create(organizationId, dto);
  }

  @Post('upload')
  @RequirePermissions(PERMISSIONS.KNOWLEDGE_MANAGE)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  upload(
    @CurrentOrganizationId() organizationId: string,
    @Body() dto: UploadKnowledgeSourceDto,
    @UploadedFile() file?: UploadedFileLike,
  ) {
    return this.sources.createFromUpload(organizationId, dto, file);
  }

  @Post('search')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.AI_AGENTS_READ)
  async search(@CurrentOrganizationId() organizationId: string, @Body() dto: SearchKnowledgeDto) {
    const items = await this.retrieval.search(organizationId, dto.query, {
      sourceIds: dto.sourceIds,
      topK: dto.topK,
    });
    return { items };
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.AI_AGENTS_READ)
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.sources.getWithPreview(organizationId, id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.KNOWLEDGE_MANAGE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateKnowledgeSourceDto,
  ) {
    return this.sources.update(organizationId, id, dto);
  }

  @Post(':id/reindex')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.KNOWLEDGE_MANAGE)
  reindex(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.sources.reindex(organizationId, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.KNOWLEDGE_MANAGE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.sources.remove(organizationId, id);
  }
}
