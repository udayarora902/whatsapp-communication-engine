import { timingSafeEqual } from 'node:crypto';

// Constant time comparison of the Authorization header against the configured scrape token.
export function isMetricsRequestAuthorized(
  header: string | string[] | undefined,
  token: string | undefined,
): boolean {
  if (!token) {
    return true;
  }
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) {
    return false;
  }
  const expected = Buffer.from(`Bearer ${token}`);
  const actual = Buffer.from(value);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
