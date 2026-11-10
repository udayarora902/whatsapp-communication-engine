import { layout, plain, RenderedEmail, escapeHtml, str, TemplateVars } from './template-helpers';

// Generic wrapper used when an in-app notification is also emailed.
export function notificationTemplate(vars: TemplateVars): RenderedEmail {
  const title = str(vars, 'title', 'Notification');
  const body = str(vars, 'body');
  const organizationName = str(vars, 'organizationName');
  const actionUrl = str(vars, 'actionUrl');
  const paragraphs = [body || title];
  if (organizationName) {
    paragraphs.push(`Workspace: ${organizationName}`);
  }
  const cta = actionUrl ? { label: 'Open WhatsApp Communication Engine', url: actionUrl } : undefined;
  return {
    subject: title,
    text: plain(paragraphs, cta),
    html: layout(title, paragraphs.map(escapeHtml), cta),
  };
}
