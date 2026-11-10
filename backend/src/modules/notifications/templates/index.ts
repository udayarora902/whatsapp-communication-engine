import { ValidationDomainError } from '../../../common/errors/domain.errors';
import { EMAIL_TEMPLATE_KEYS, EmailTemplateKey } from '../notifications.contracts';
import { emailVerificationTemplate } from './email-verification';
import { invitationTemplate } from './invitation';
import { notificationTemplate } from './notification';
import { passwordResetTemplate } from './password-reset';
import { paymentFailedTemplate } from './payment-failed';
import { slaBreachTemplate } from './sla-breach';
import { RenderedEmail, TemplateVars } from './template-helpers';
import { usageThresholdTemplate } from './usage-threshold';

const TEMPLATES: Record<EmailTemplateKey, (vars: TemplateVars) => RenderedEmail> = {
  invitation: invitationTemplate,
  email_verification: emailVerificationTemplate,
  password_reset: passwordResetTemplate,
  usage_threshold: usageThresholdTemplate,
  payment_failed: paymentFailedTemplate,
  sla_breach: slaBreachTemplate,
  notification: notificationTemplate,
};

export function isEmailTemplateKey(key: string): key is EmailTemplateKey {
  return (EMAIL_TEMPLATE_KEYS as readonly string[]).includes(key);
}

export function renderEmailTemplate(key: string, vars: TemplateVars): RenderedEmail {
  if (!isEmailTemplateKey(key)) {
    throw new ValidationDomainError(`Unknown email template: ${key}`);
  }
  return TEMPLATES[key](vars);
}

export type { RenderedEmail, TemplateVars } from './template-helpers';
