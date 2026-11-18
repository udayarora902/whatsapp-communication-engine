import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProduces, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { CurrentOrganizationId } from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { Public } from '../../../common/decorators/public.decorator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { CreateEntryLinkDto, QrQueryDto, UpdateEntryLinkDto } from '../dto/entry-links.dto';
import { EntryLinksService } from './entry-links.service';

@ApiTags('growth')
@ApiBearerAuth()
@Controller('v1/growth/links')
export class EntryLinksController {
  constructor(private readonly links: EntryLinksService) {}

  @Post()
  @RequirePermissions(PERMISSIONS.GROWTH_MANAGE)
  create(@CurrentOrganizationId() organizationId: string, @Body() dto: CreateEntryLinkDto) {
    return this.links.create(organizationId, dto);
  }

  @Get()
  @RequirePermissions(PERMISSIONS.GROWTH_READ)
  list(@CurrentOrganizationId() organizationId: string, @Query() query: PaginationQueryDto) {
    return this.links.list(organizationId, query);
  }

  @Get(':id/qr.svg')
  @RequirePermissions(PERMISSIONS.GROWTH_READ)
  @ApiProduces('image/svg+xml')
  @Header('Content-Type', 'image/svg+xml; charset=utf-8')
  @Header('Cache-Control', 'private, max-age=300')
  qr(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: QrQueryDto,
  ) {
    return this.links.qrSvg(organizationId, id, query.target);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.GROWTH_READ)
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.links.get(organizationId, id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.GROWTH_MANAGE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEntryLinkDto,
  ) {
    return this.links.update(organizationId, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.GROWTH_MANAGE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.links.remove(organizationId, id);
  }
}

// Served outside the api prefix (see API_PREFIX_EXCLUDES) so printed short links stay short.
@ApiTags('growth')
@Controller('w')
export class EntryLinkRedirectController {
  constructor(private readonly links: EntryLinksService) {}

  @Get(':slug')
  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async redirect(@Param('slug') slug: string, @Res() res: Response): Promise<void> {
    const url = await this.links.resolveRedirect(slug);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(302, url);
  }
}
