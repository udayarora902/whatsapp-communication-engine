export const PRIVACY_JOBS = {
  EXPORT: 'export',
  ERASE: 'erase',
} as const;

export type PrivacyJobName = (typeof PRIVACY_JOBS)[keyof typeof PRIVACY_JOBS];

export interface PrivacyJobData {
  organizationId: string;
  requestId: string;
}

export const PRIVACY_JOB_ATTEMPTS = 3;
export const EXPORT_URL_TTL_SECONDS = 900;
export const EXPORT_BATCH_SIZE = 1000;

// BullMQ accepts a colon in custom ids only when the id splits into exactly three parts.
export function privacyJobId(requestId: string, job: PrivacyJobName): string {
  return `privacy:${requestId}:${job}`;
}
