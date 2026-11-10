import { layout, plain, RenderedEmail, escapeHtml, str, TemplateVars } from './template-helpers';

export function slaBreachTemplate(vars: TemplateVars): RenderedEmail {
  const contactName = str(vars, 'contactName', 'A customer');
  const conversationUrl = str(vars, 'conversationUrl');
  const waitingMinutes = str(vars, 'waitingMinutes', '0');
  const assigneeName = str(vars, 'assigneeName', 'unassigned');
  const paragraphs = [
    `${contactName} has been waiting ${waitingMinutes} minutes for a reply, which breaches the response SLA.`,
    `Assignee: ${assigneeName}.`,
  ];
  const cta = conversationUrl ? { label: 'Open conversation', url: conversationUrl } : undefined;
  return {
    subject: `SLA breached: ${contactName} waiting ${waitingMinutes} minutes`,
    text: plain(paragraphs, cta),
    html: layout('SLA breach', paragraphs.map(escapeHtml), cta),
  };
}
