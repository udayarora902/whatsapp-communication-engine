import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Public } from '../../../common/decorators/public.decorator';
import { LinkRedirectService } from '../services/link-redirect.service';

const NOT_FOUND_HTML =
  '<!doctype html><html><head><meta charset="utf-8"><title>Link not found</title>' +
  '<meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
  '<body style="font-family:sans-serif;text-align:center;padding:48px">' +
  '<h1>Link not found</h1><p>This link is invalid or has expired.</p></body></html>';

function header(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

// Served at /l/:code outside the api prefix so short links stay short.
@ApiExcludeController()
@Public()
@Controller('l')
export class LinkRedirectController {
  constructor(private readonly redirects: LinkRedirectService) {}

  @Get(':code')
  async redirect(
    @Param('code') code: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex');
    const target = await this.redirects.resolve(code);
    if (!target) {
      res.status(404).type('html').send(NOT_FOUND_HTML);
      return;
    }
    await this.redirects.recordClick(code, {
      ip: req.ip,
      userAgent: header(req.headers['user-agent']),
      referer: header(req.headers.referer),
    });
    res.redirect(302, target);
  }
}
