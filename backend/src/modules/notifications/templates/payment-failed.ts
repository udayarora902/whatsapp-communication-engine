import { layout, plain, RenderedEmail, escapeHtml, str, TemplateVars } from './template-helpers';

export function paymentFailedTemplate(vars: TemplateVars): RenderedEmail {
  const organizationName = str(vars, 'organizationName', 'your workspace');
  const invoiceNumber = str(vars, 'invoiceNumber');
  const amount = str(vars, 'amount');
  const billingUrl = str(vars, 'billingUrl');
  const paragraphs = [
    `We could not collect the subscription payment for ${organizationName}${invoiceNumber ? ` (invoice ${invoiceNumber})` : ''}.`,
    amount ? `Amount due: ${amount}.` : 'Please update your payment method to avoid interruption.',
    'The subscription stays active for a short grace period while we retry.',
  ];
  const cta = billingUrl ? { label: 'Update payment method', url: billingUrl } : undefined;
  return {
    subject: 'Action required: payment failed',
    text: plain(paragraphs, cta),
    html: layout('Payment failed', paragraphs.map(escapeHtml), cta),
  };
}
