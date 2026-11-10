import { EMAIL_TEMPLATE_KEYS } from '../notifications.contracts';
import { shouldEmail } from '../email/email-policy';
import { LogEmailSender } from '../email/log-email.sender';
import { renderEmailTemplate } from './index';

describe('email templates', () => {
  it.each(EMAIL_TEMPLATE_KEYS.map((k) => [k]))('renders %s with subject, text and html', (key) => {
    const out = renderEmailTemplate(key, {
      organizationName: 'Acme',
      acceptUrl: 'https://x/accept',
      title: 'T',
    });
    expect(out.subject.length).toBeGreaterThan(0);
    expect(out.text.length).toBeGreaterThan(0);
    expect(out.html).toContain('<html>');
  });

  it('escapes html in variables', () => {
    const out = renderEmailTemplate('invitation', {
      organizationName: '<script>x</script>',
      acceptUrl: 'https://x',
    });
    expect(out.html).not.toContain('<script>');
    expect(out.html).toContain('&lt;script&gt;');
    expect(out.text).toContain('https://x');
  });

  it('marks the usage threshold as reached at 100 percent', () => {
    expect(
      renderEmailTemplate('usage_threshold', { meterLabel: 'Messages sent', threshold: 100 })
        .subject,
    ).toBe('Messages sent limit reached');
    expect(
      renderEmailTemplate('usage_threshold', { meterLabel: 'Messages sent', threshold: 80 })
        .subject,
    ).toContain('80%');
  });

  it('rejects unknown templates', () => {
    expect(() => renderEmailTemplate('nope', {})).toThrow();
  });
});

describe('email policy and log sender', () => {
  it('emails billing, security and integration errors or when forced', () => {
    expect(shouldEmail('billing.payment_failed')).toBe(true);
    expect(shouldEmail('security.new_login')).toBe(true);
    expect(shouldEmail('integration.error')).toBe(true);
    expect(shouldEmail('inbox.assigned')).toBe(false);
    expect(shouldEmail('inbox.assigned', { email: true })).toBe(true);
    expect(shouldEmail('billing.x', { email: false })).toBe(false);
  });

  it('keeps only the last 100 messages', async () => {
    const sender = new LogEmailSender();
    for (let i = 0; i < 105; i += 1) {
      await sender.send({ to: `u${i}@x.com`, subject: 's', text: 't', html: 'h' });
    }
    expect(sender.all()).toHaveLength(100);
    expect(sender.all()[0].to).toBe('u5@x.com');
    expect(sender.findTo('U104@x.com')).toHaveLength(1);
  });
});
