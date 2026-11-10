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
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
  CurrentUserId,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { AiAgentRunsService } from './ai-agent-runs.service';
import { AiAgentToolsService } from './ai-agent-tools.service';
import { AiRunFeedbackService } from './ai-run-feedback.service';
import { AiAgentsService } from './ai-agents.service';
import { CreateAiAgentToolDto, UpdateAiAgentToolDto } from './dto/ai-agent-tools.dto';
import {
  CreateAiAgentDto,
  MetricsQueryDto,
  PlaygroundRequestDto,
  UpdateAiAgentDto,
} from './dto/ai-agents.dto';
import { AiRunFeedbackDto } from './dto/ai-run-feedback.dto';
import { PlaygroundService } from './runner/playground.service';

@ApiTags('ai-agents')
@ApiBearerAuth()
@Controller('v1/ai-agents')
export class AiAgentsController {
  constructor(
    private readonly agents: AiAgentsService,
    private readonly tools: AiAgentToolsService,
    private readonly runs: AiAgentRunsService,
    private readonly playground: PlaygroundService,
    private readonly feedback: AiRunFeedbackService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.AI_AGENTS_READ)
  list(@CurrentOrganizationId() organizationId: string, @Query() query: PaginationQueryDto) {
    return this.agents.list(organizationId, query);
  }

  @Get('tool-catalog')
  @RequirePermissions(PERMISSIONS.AI_AGENTS_READ)
  catalog() {
    return this.tools.catalog();
  }

  @Post()
  @RequirePermissions(PERMISSIONS.AI_AGENTS_WRITE)
  create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUserId() userId: string,
    @Body() dto: CreateAiAgentDto,
  ) {
    return this.agents.create(organizationId, userId, dto);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.AI_AGENTS_READ)
  async get(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const agent = await this.agents.getById(organizationId, id);
    return { ...agent, tools: await this.tools.list(organizationId, id) };
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.AI_AGENTS_WRITE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAiAgentDto,
  ) {
    return this.agents.update(organizationId, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.AI_AGENTS_WRITE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.agents.remove(organizationId, id);
  }

  @Post(':id/activate')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.AI_AGENTS_WRITE)
  activate(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.agents.setStatus(organizationId, id, 'ACTIVE');
  }

  @Post(':id/pause')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.AI_AGENTS_WRITE)
  pause(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.agents.setStatus(organizationId, id, 'PAUSED');
  }

  @Post(':id/test')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.AI_AGENTS_WRITE)
  test(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PlaygroundRequestDto,
  ) {
    return this.playground.test(organizationId, id, dto);
  }

  @Get(':id/runs')
  @RequirePermissions(PERMISSIONS.AI_AGENTS_READ)
  listRuns(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.runs.list(organizationId, id, query);
  }

  @Get(':id/runs/:runId')
  @RequirePermissions(PERMISSIONS.AI_AGENTS_READ)
  getRun(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('runId', ParseUUIDPipe) runId: string,
  ) {
    return this.runs.getDetail(organizationId, id, runId);
  }

  @Post(':id/feedback')
  @RequirePermissions(PERMISSIONS.AI_AGENTS_READ)
  submitFeedback(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AiRunFeedbackDto,
  ) {
    return this.feedback.submit(principal, organizationId, id, dto);
  }

  @Get(':id/feedback')
  @RequirePermissions(PERMISSIONS.AI_AGENTS_READ)
  feedbackSummary(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.feedback.summary(organizationId, id);
  }

  @Get(':id/metrics')
  @RequirePermissions(PERMISSIONS.AI_AGENTS_READ)
  metrics(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: MetricsQueryDto,
  ) {
    return this.runs.metrics(organizationId, id, query);
  }

  @Get(':id/tools')
  @RequirePermissions(PERMISSIONS.AI_AGENTS_READ)
  listTools(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.tools.list(organizationId, id);
  }

  @Post(':id/tools')
  @RequirePermissions(PERMISSIONS.AI_AGENTS_WRITE)
  addTool(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateAiAgentToolDto,
  ) {
    return this.tools.create(organizationId, id, dto);
  }

  @Patch(':id/tools/:toolId')
  @RequirePermissions(PERMISSIONS.AI_AGENTS_WRITE)
  updateTool(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('toolId', ParseUUIDPipe) toolId: string,
    @Body() dto: UpdateAiAgentToolDto,
  ) {
    return this.tools.update(organizationId, id, toolId, dto);
  }

  @Delete(':id/tools/:toolId')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.AI_AGENTS_WRITE)
  async removeTool(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('toolId', ParseUUIDPipe) toolId: string,
  ): Promise<void> {
    await this.tools.remove(organizationId, id, toolId);
  }
}
