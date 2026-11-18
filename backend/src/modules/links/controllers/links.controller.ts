import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentOrganizationId } from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { ValidationDomainError } from '../../../common/errors/domain.errors';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { CreateLinkDto, LinkSummaryQueryDto, ListLinksQueryDto } from '../dto/links.dto';
import { LinksService } from '../links.service';
import { LinksQueryService } from '../services/links-query.service';

@ApiTags('links')
@ApiBearerAuth()
@Controller('v1/links')
export class LinksController {
  constructor(
    private readonly links: LinksService,
    private readonly queries: LinksQueryService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.GROWTH_READ)
  @ApiOperation({ summary: 'List tracked links with optional campaign, contact and date filters' })
  list(@CurrentOrganizationId() organizationId: string, @Query() query: ListLinksQueryDto) {
    return this.queries.list(organizationId, query);
  }

  @Get('summary')
  @RequirePermissions(PERMISSIONS.GROWTH_READ)
  @ApiOperation({ summary: 'Click totals, unique and bot clicks, and top target URLs' })
  summary(@CurrentOrganizationId() organizationId: string, @Query() query: LinkSummaryQueryDto) {
    return this.queries.summary(organizationId, query.campaignId);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.GROWTH_READ)
  @ApiOperation({ summary: 'Tracked link with its recent click timeline' })
  detail(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.queries.detail(organizationId, id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.GROWTH_MANAGE)
  @ApiOperation({ summary: 'Create a standalone tracked short link' })
  create(@CurrentOrganizationId() organizationId: string, @Body() dto: CreateLinkDto) {
    let expiresAt: Date | undefined;
    if (dto.expiresAt) {
      expiresAt = new Date(dto.expiresAt);
      if (expiresAt.getTime() <= Date.now()) {
        throw new ValidationDomainError('expiresAt must be in the future');
      }
    }
    return this.links.createTrackedLink(
      dto.targetUrl,
      { organizationId, utm: dto.utm ? toUtmRecord(dto.utm) : undefined },
      { expiresAt },
    );
  }
}

function toUtmRecord(utm: CreateLinkDto['utm']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(utm ?? {})) {
    if (typeof value === 'string') {
      out[key] = value;
    }
  }
  return out;
}
