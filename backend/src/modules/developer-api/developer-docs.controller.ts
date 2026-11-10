import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AllowApiKey, RequirePermissions } from '../../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { eventCatalog } from './event-catalog';
import { MAX_DELIVERY_ATTEMPTS, RETRY_SCHEDULE_MS } from './webhook-delivery-schedule';
import {
  DELIVERY_HEADER,
  EVENT_HEADER,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  VERIFICATION_SNIPPET,
} from './webhook-signature';

@ApiTags('developer')
@ApiBearerAuth()
@ApiSecurity('api-key')
@Controller('v1/developer')
@AllowApiKey()
@RequirePermissions(PERMISSIONS.WEBHOOKS_MANAGE)
export class DeveloperDocsController {
  @Get('events')
  events() {
    return eventCatalog();
  }

  @Get('signature-verification')
  signatureVerification() {
    return {
      scheme:
        't={unix seconds},v1={hex HMAC-SHA256 of "{t}.{raw body}" using the subscription secret}',
      headers: {
        signature: SIGNATURE_HEADER,
        timestamp: TIMESTAMP_HEADER,
        event: EVENT_HEADER,
        delivery: DELIVERY_HEADER,
      },
      toleranceSeconds: 300,
      retries: {
        maxAttempts: MAX_DELIVERY_ATTEMPTS,
        delaysSeconds: RETRY_SCHEDULE_MS.map((ms) => ms / 1000),
        disableAfterConsecutiveFailures: 20,
      },
      snippet: VERIFICATION_SNIPPET,
    };
  }
}
