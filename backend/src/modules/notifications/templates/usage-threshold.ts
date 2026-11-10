import { layout, plain, RenderedEmail, escapeHtml, str, TemplateVars } from './template-helpers';

export function usageThresholdTemplate(vars: TemplateVars): RenderedEmail {
  const organizationName = str(vars, 'organizationName', 'your workspace');
  const meter = str(vars, 'meterLabel', str(vars, 'meter', 'usage'));
  const threshold = str(vars, 'threshold', '80');
  const total = str(vars, 'total', '0');
  const limit = str(vars, 'limit', '0');
  const planKey = str(vars, 'planKey', 'current');
  const period = str(vars, 'period', '');
  const billingUrl = str(vars, 'billingUrl');
  const reached = Number(threshold) >= 100;
  const paragraphs = [
    reached
      ? `${organizationName} has reached its ${meter} limit for ${period}.`
      : `${organizationName} has used ${threshold}% of its ${meter} allowance for ${period}.`,
    `${total} of ${limit} included in the ${planKey} plan.`,
    reached
      ? 'Further usage of this meter is blocked until the next period or an upgrade.'
      : 'Consider upgrading before the limit is reached.',
  ];
  const cta = billingUrl ? { label: 'Review plan', url: billingUrl } : undefined;
  return {
    subject: reached ? `${meter} limit reached` : `${meter} at ${threshold}% of plan limit`,
    text: plain(paragraphs, cta),
    html: layout('Usage alert', paragraphs.map(escapeHtml), cta),
  };
}
