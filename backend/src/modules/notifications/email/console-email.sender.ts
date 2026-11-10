import { Logger } from '@nestjs/common';
import { EmailMessage, EmailSender } from './email-sender.interface';

// Development sender. Logs the envelope at debug level and never the full body, so a verbose log
// does not leak reset links or invitation tokens.
export class ConsoleEmailSender implements EmailSender {
  readonly name = 'console';
  private readonly logger = new Logger(ConsoleEmailSender.name);

  async send(message: EmailMessage): Promise<void> {
    this.logger.debug(`Email to ${message.to}: ${message.subject} (${message.text.length} chars)`);
  }
}
