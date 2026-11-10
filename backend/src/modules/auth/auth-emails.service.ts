import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationsService } from '../notifications/notifications.service';

interface Recipient {
  id: string;
  email: string;
  fullName: string;
}

// Builds links against the frontend and hands delivery to the notifications queue. Enqueue
// failures are logged but never fail the request, because the user can always ask for a resend.
@Injectable()
export class AuthEmailsService {
  private readonly logger = new Logger(AuthEmailsService.name);
  private readonly frontendUrl: string;

  constructor(
    private readonly notifications: NotificationsService,
    config: ConfigService,
  ) {
    const url = config.get<string>('security.frontendUrl') ?? 'http://localhost:3001';
    this.frontendUrl = url.replace(/\/+$/, '');
  }

  link(path: string, token: string): string {
    return `${this.frontendUrl}${path}?token=${encodeURIComponent(token)}`;
  }

  async sendVerification(user: Recipient, token: string): Promise<void> {
    await this.send(user, 'email_verification', {
      fullName: user.fullName,
      verifyUrl: this.link('/verify-email', token),
    });
  }

  async sendPasswordReset(user: Recipient, token: string): Promise<void> {
    await this.send(user, 'password_reset', {
      fullName: user.fullName,
      resetUrl: this.link('/reset-password', token),
      expiresInMinutes: 60,
    });
  }

  private async send(
    user: Recipient,
    template: string,
    vars: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.notifications.sendTransactionalEmail(user.email, template, vars);
    } catch (error) {
      this.logger.error(
        `Could not enqueue ${template} email for user ${user.id}: ${(error as Error).message}`,
      );
    }
  }
}
