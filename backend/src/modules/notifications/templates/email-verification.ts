import { layout, plain, RenderedEmail, escapeHtml, str, TemplateVars } from './template-helpers';

export function emailVerificationTemplate(vars: TemplateVars): RenderedEmail {
  const name = str(vars, 'fullName', 'there');
  const verifyUrl = str(vars, 'verifyUrl');
  const paragraphs = [
    `Hi ${name}, confirm your email address to finish setting up your WhatsApp Communication Engine account.`,
    'If you did not create an account you can ignore this message.',
  ];
  const cta = { label: 'Verify email', url: verifyUrl };
  return {
    subject: 'Verify your email address',
    text: plain(paragraphs, cta),
    html: layout('Verify your email', paragraphs.map(escapeHtml), cta),
  };
}
