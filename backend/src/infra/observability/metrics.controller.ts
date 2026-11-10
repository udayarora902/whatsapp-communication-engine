import { Controller, Get, HttpStatus, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { DomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { isMetricsRequestAuthorized } from './metrics-auth';
import { MetricsService } from './metrics.service';
import { SkipTimeout } from './skip-timeout.decorator';

@ApiExcludeController()
@Public()
@SkipThrottle()
@SkipTimeout()
@Controller('metrics')
export class MetricsController {
  constructor(
    private readonly config: ConfigService,
    private readonly metrics: MetricsService,
  ) {}

  @Get()
  async scrape(@Req() req: Request, @Res() res: Response): Promise<void> {
    if (this.config.get<boolean>('observability.metricsEnabled') === false) {
      throw new NotFoundDomainError('Metrics endpoint');
    }
    const token = this.config.get<string>('observability.metricsToken');
    if (!isMetricsRequestAuthorized(req.headers.authorization, token)) {
      throw new DomainError('UNAUTHORIZED', 'Invalid metrics token', HttpStatus.UNAUTHORIZED);
    }
    res.setHeader('content-type', this.metrics.contentType);
    res.setHeader('cache-control', 'no-store');
    res.status(200).send(await this.metrics.render());
  }
}
