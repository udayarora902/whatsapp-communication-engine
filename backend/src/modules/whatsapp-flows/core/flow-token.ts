import { randomBytes } from 'node:crypto';

const TOKEN_PATTERN =
  /^flow:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):[A-Za-z0-9_-]+$/i;

// Flow tokens identify the WhatsAppFlow row a completed response belongs to. Meta echoes the token
// back inside response_json, so the row id is embedded and a random suffix keeps tokens unique.
export function newFlowToken(flowRowId: string): string {
  return `flow:${flowRowId}:${randomBytes(9).toString('base64url')}`;
}

export function flowRowIdFromToken(token: string | undefined | null): string | null {
  if (!token) {
    return null;
  }
  const match = TOKEN_PATTERN.exec(token);
  return match ? match[1].toLowerCase() : null;
}
