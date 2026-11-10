import { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConsoleEmailSender } from './console-email.sender';
import { EMAIL_SENDER, EmailSender } from './email-sender.interface';
import { LogEmailSender } from './log-email.sender';
import { SmtpEmailSender } from './smtp-email.sender';

// SMTP wins when configured; tests get the in-memory sender so they can inspect messages;
// everything else logs to the console.
export function createEmailSender(
  smtpUrl: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): EmailSender {
  if (smtpUrl && smtpUrl.length > 0) {
    return new SmtpEmailSender(smtpUrl);
  }
  if (env.NODE_ENV === 'test') {
    return new LogEmailSender();
  }
  return new ConsoleEmailSender();
}

export const emailSenderProvider: Provider = {
  provide: EMAIL_SENDER,
  inject: [ConfigService],
  useFactory: (config: ConfigService) =>
    createEmailSender(config.get<string>('integrations.smtpUrl')),
};
