import { Logger } from '@nestjs/common';
import { SmtpClient, SmtpClientOptions } from '../../integrations/connectors/smtp/smtp-client';
import { EmailMessage, EmailSender } from './email-sender.interface';

export interface SmtpUrlSettings {
  options: SmtpClientOptions;
  from: string;
}

// Accepts smtp://user:pass@host:port (STARTTLS when offered) and smtps://user:pass@host:port
// (implicit TLS). An optional ?from= query sets the envelope sender.
export function parseSmtpUrl(
  smtpUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): SmtpUrlSettings {
  let url: URL;
  try {
    url = new URL(smtpUrl);
  } catch {
    throw new Error('SMTP_URL is not a valid URL');
  }
  const secure = url.protocol === 'smtps:';
  if (!secure && url.protocol !== 'smtp:') {
    throw new Error('SMTP_URL must use smtp:// or smtps://');
  }
  if (!url.hostname) {
    throw new Error('SMTP_URL must include a host');
  }
  const port = url.port ? Number(url.port) : secure ? 465 : 587;
  const from =
    url.searchParams.get('from') ??
    env.EMAIL_FROM ??
    `no-reply@${url.hostname.replace(/^smtp\./, '')}`;
  return {
    from,
    options: {
      host: url.hostname,
      port,
      secure,
      user: url.username ? decodeURIComponent(url.username) : undefined,
      password: url.password ? decodeURIComponent(url.password) : undefined,
      timeoutMs: 15000,
    },
  };
}

// Sends platform email through the integrations SMTP client. One connection per message keeps
// the sender stateless across BullMQ retries; volume is low (notifications and auth email).
export class SmtpEmailSender implements EmailSender {
  readonly name = 'smtp';
  private readonly logger = new Logger(SmtpEmailSender.name);
  private readonly settings: SmtpUrlSettings;

  constructor(
    smtpUrl: string,
    private readonly overrides: Partial<SmtpClientOptions> = {},
  ) {
    this.settings = parseSmtpUrl(smtpUrl);
  }

  async send(message: EmailMessage): Promise<void> {
    const client = new SmtpClient({ ...this.settings.options, ...this.overrides });
    try {
      await client.connect();
      await client.ehlo();
      await client.startTlsIfOffered();
      await client.authenticate();
      await client.send({
        from: this.settings.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
    } catch (error) {
      this.logger.warn(`SMTP delivery failed: ${(error as Error).message}`);
      throw error;
    } finally {
      await client.quit().catch(() => undefined);
    }
  }
}
