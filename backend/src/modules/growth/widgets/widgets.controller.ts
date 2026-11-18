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
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { CurrentOrganizationId } from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { Public } from '../../../common/decorators/public.decorator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { ForbiddenDomainError } from '../../../common/errors/domain.errors';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { originMatches } from '../common/origin-match';
import {
  CreateWidgetDto,
  UpdateWidgetDto,
  WidgetOptInDto,
  WidgetScriptQueryDto,
} from '../dto/widgets.dto';
import { WidgetOptInService } from './widget-opt-in.service';
import { WidgetsService } from './widgets.service';

function allowOrigin(res: Response, origin: string): void {
  // Echo only an origin that already matched the widget allow list; never a wildcard.
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
}

// Registered before WidgetsController so the literal public segment never reaches /:id routes.
@ApiTags('growth')
@Controller('v1/growth/widgets/public')
export class WidgetPublicController {
  constructor(
    private readonly widgets: WidgetsService,
    private readonly optIns: WidgetOptInService,
  ) {}

  @Get(':publicKey/config')
  @Public()
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async config(
    @Param('publicKey') publicKey: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const widget = await this.widgets.findActiveByKey(publicKey);
    const origin = req.headers.origin;
    res.setHeader('Vary', 'Origin');
    if (!origin || !originMatches(origin, widget.allowedOrigins)) {
      throw new ForbiddenDomainError('Origin is not allowed for this widget');
    }
    allowOrigin(res, origin);
    res.setHeader('Cache-Control', 'public, max-age=60');
    return this.widgets.publicConfig(widget);
  }

  @Post(':publicKey/opt-in')
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async optIn(
    @Param('publicKey') publicKey: string,
    @Body() dto: WidgetOptInDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const origin = req.headers.origin;
    const result = await this.optIns.optIn(publicKey, dto, {
      origin,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    allowOrigin(res, origin as string);
    res.setHeader('Cache-Control', 'no-store');
    return result;
  }
}

@ApiTags('growth')
@ApiBearerAuth()
@Controller('v1/growth/widgets')
@RequirePermissions(PERMISSIONS.GROWTH_MANAGE)
export class WidgetsController {
  constructor(private readonly widgets: WidgetsService) {}

  @Post()
  create(@CurrentOrganizationId() organizationId: string, @Body() dto: CreateWidgetDto) {
    return this.widgets.create(organizationId, dto);
  }

  @Get()
  list(@CurrentOrganizationId() organizationId: string, @Query() query: PaginationQueryDto) {
    return this.widgets.list(organizationId, query);
  }

  @Get(':id/embed')
  embed(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.widgets.embed(organizationId, id);
  }

  @Get(':id')
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.widgets.get(organizationId, id);
  }

  @Patch(':id')
  update(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWidgetDto,
  ) {
    return this.widgets.update(organizationId, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.widgets.remove(organizationId, id);
  }
}

// Served outside the api prefix at /widget/v1.js so embed snippets stay stable.
@ApiTags('growth')
@Controller('widget')
export class WidgetScriptController {
  constructor(private readonly widgets: WidgetsService) {}

  @Get('v1.js')
  @Public()
  @Throttle({ default: { limit: 300, ttl: 60000 } })
  async script(@Query() query: WidgetScriptQueryDto, @Res() res: Response): Promise<void> {
    const body = await this.widgets.script(query.key);
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    // Helmet defaults to same-origin, which would stop third party pages from loading the script.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(body);
  }
}
