import { assertPublicUrl, SsrfBlockedError } from '../../infra/http/ssrf-guard';
import { ValidationDomainError } from '../../common/errors/domain.errors';

// Escape hatch for the e2e suite, which receives webhooks on a loopback server. It only takes
// effect under NODE_ENV=test so a production deployment can never be talked into delivering to
// private networks.
export function allowPrivateWebhookTargets(): boolean {
  return process.env.NODE_ENV === 'test' && process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS === 'true';
}

export async function assertWebhookUrl(url: string): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ValidationDomainError('url must be a valid absolute URL');
  }
  if (allowPrivateWebhookTargets()) {
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new ValidationDomainError('url must use http or https');
    }
    return;
  }
  if (parsed.protocol !== 'https:') {
    throw new ValidationDomainError('url must use https');
  }
  try {
    await assertPublicUrl(url);
  } catch (error) {
    if (error instanceof SsrfBlockedError) {
      throw new ValidationDomainError('url must point to a public host', { reason: error.message });
    }
    throw new ValidationDomainError('url could not be resolved');
  }
}
