import { Logger } from '@nestjs/common';
import { EmailMessage, EmailSender } from './email-sender.interface';

const MAX_STORED = 100;

// Test sender. Keeps the last 100 messages in memory so tests can assert on what would have been sent.
export class LogEmailSender implements EmailSender {
  readonly name = 'log';
  private readonly logger = new Logger(LogEmailSender.name);
  private readonly messages: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.messages.push(message);
    if (this.messages.length > MAX_STORED) {
      this.messages.splice(0, this.messages.length - MAX_STORED);
    }
    this.logger.debug(`Email to ${message.to}: ${message.subject}`);
  }

  all(): EmailMessage[] {
    return [...this.messages];
  }

  findTo(address: string): EmailMessage[] {
    return this.messages.filter((m) => m.to.toLowerCase() === address.toLowerCase());
  }

  clear(): void {
    this.messages.length = 0;
  }
}
