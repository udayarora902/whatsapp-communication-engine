export interface NotifyInput {
  organizationId: string;
  // Omit userId for an organization wide notification visible to every member.
  userId?: string;
  type: string;
  title: string;
  body?: string;
  // Set data.email to true to force an email on top of the in-app notification.
  data?: Record<string, unknown>;
}

export const NOTIFICATION_CREATED_EVENT = 'notification.created';

export interface NotificationCreatedPayload extends Record<string, unknown> {
  notificationId: string;
  userId: string | null;
  type: string;
  title: string;
}

export const NOTIFICATION_JOBS = {
  NOTIFICATION_EMAIL: 'notification-email',
  TRANSACTIONAL_EMAIL: 'transactional-email',
} as const;

export interface NotificationEmailJob {
  organizationId: string;
  notificationId: string;
}

export interface TransactionalEmailJob {
  to: string;
  templateKey: string;
  vars: Record<string, unknown>;
  organizationId?: string;
}

export const EMAIL_TEMPLATE_KEYS = [
  'invitation',
  'email_verification',
  'password_reset',
  'usage_threshold',
  'payment_failed',
  'sla_breach',
  'notification',
] as const;

export type EmailTemplateKey = (typeof EMAIL_TEMPLATE_KEYS)[number];
