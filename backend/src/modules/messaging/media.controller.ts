import { Controller, Get, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentOrganizationId } from '../../common/decorators/current-principal.decorator';
import { AllowApiKey, RequirePermissions } from '../../common/decorators/permissions.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { MAX_MEDIA_BYTES, MediaService, UploadedFileLike } from './media.service';

@ApiTags('media')
@Controller('v1/media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post()
  @ApiBearerAuth()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.MESSAGES_SEND)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_MEDIA_BYTES, files: 1 } }))
  upload(@CurrentOrganizationId() organizationId: string, @UploadedFile() file?: UploadedFileLike) {
    return this.media.upload(organizationId, file);
  }

  // Target of the signed urls produced by the local storage driver in development and tests.
  @Public()
  @Get('local')
  async serveLocal(
    @Query('key') key: string,
    @Query('expires') expires: string,
    @Query('signature') signature: string,
    @Res() res: Response,
  ): Promise<void> {
    const { body, contentType } = await this.media.serveLocal(
      key ?? '',
      expires ?? '',
      signature ?? '',
    );
    res.setHeader('content-type', contentType);
    res.setHeader('cache-control', 'private, max-age=300');
    res.setHeader('x-content-type-options', 'nosniff');
    res.status(200).send(body);
  }
}
