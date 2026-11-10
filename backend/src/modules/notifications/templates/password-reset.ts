import { layout, plain, RenderedEmail, escapeHtml, str, TemplateVars } from './template-helpers';

export function passwordResetTemplate(vars: TemplateVars): RenderedEmail {
  const name = str(vars, 'fullName', 'there');
  const resetUrl = str(vars, 'resetUrl');
  const expiresInMinutes = str(vars, 'expiresInMinutes', '60');
  const paragraphs = [
    `Hi ${name}, we received a request to reset your password.`,
    `The link below expires in ${expiresInMinutes} minutes. If you did not request a reset, no action is needed.`,
  ];
  const cta = { label: 'Reset password', url: resetUrl };
  return {
    subject: 'Reset your WhatsApp Communication Engine password',
    text: plain(paragraphs, cta),
    html: layout('Reset your password', paragraphs.map(escapeHtml), cta),
  };
}
