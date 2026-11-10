// Notification types that always produce an email in addition to the in-app notification.
const EMAIL_PREFIXES = ['billing.', 'security.'];
const EMAIL_TYPES = new Set(['integration.error']);

export function shouldEmail(type: string, data?: Record<string, unknown>): boolean {
  if (data && data.email === true) {
    return true;
  }
  if (data && data.email === false) {
    return false;
  }
  return EMAIL_TYPES.has(type) || EMAIL_PREFIXES.some((prefix) => type.startsWith(prefix));
}
