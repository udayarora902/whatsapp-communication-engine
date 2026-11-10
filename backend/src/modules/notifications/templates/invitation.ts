import { layout, plain, RenderedEmail, escapeHtml, str, TemplateVars } from './template-helpers';

export function invitationTemplate(vars: TemplateVars): RenderedEmail {
  const organizationName = str(vars, 'organizationName', 'a WhatsApp Communication Engine workspace');
  const inviterName = str(vars, 'inviterName', 'A teammate');
  const roleName = str(vars, 'roleName', 'member');
  const acceptUrl = str(vars, 'acceptUrl');
  const expiresInDays = str(vars, 'expiresInDays', '7');
  const paragraphs = [
    `${inviterName} invited you to join ${organizationName} as ${roleName}.`,
    `The invitation expires in ${expiresInDays} days.`,
  ];
  const cta = { label: 'Accept invitation', url: acceptUrl };
  return {
    subject: `You are invited to join ${organizationName}`,
    text: plain(paragraphs, cta),
    html: layout('You have been invited', paragraphs.map(escapeHtml), cta),
  };
}
