import { CsatScale } from './inbox-automation-settings';

export const CSAT_COMMENT_WINDOW_MS = 60 * 60 * 1000;
export const CSAT_JOB_NAME = 'csat-survey';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const REPLY_ID = new RegExp(`^csat:(${UUID}):([1-5])$`, 'i');

// Thumbs are stored on the same 1 to 5 range as stars (up is 5, down is 1) so averages and
// satisfaction rates stay comparable when a tenant switches scales.
export const THUMBS_UP = 5;
export const THUMBS_DOWN = 1;

export interface CsatReply {
  responseId: string;
  rating: number;
}

export function csatReplyId(responseId: string, rating: number): string {
  return `csat:${responseId}:${rating}`;
}

export function parseCsatReplyId(id: string | null | undefined): CsatReply | null {
  if (!id) {
    return null;
  }
  const match = REPLY_ID.exec(id.trim());
  if (!match) {
    return null;
  }
  return { responseId: match[1].toLowerCase(), rating: Number(match[2]) };
}

export function isCsatReplyId(id: string | null | undefined): boolean {
  return parseCsatReplyId(id) !== null;
}

// BullMQ accepts a colon in a custom job id only when the id splits into exactly three parts.
export function csatJobId(conversationId: string, resolvedAt: Date): string {
  return `csat:${conversationId}:${resolvedAt.getTime()}`;
}

const STAR_LABELS: Record<number, string> = {
  5: 'Excellent',
  4: 'Good',
  3: 'Okay',
  2: 'Poor',
  1: 'Very poor',
};

// Stars go out as a list message (WhatsApp allows at most three reply buttons) and thumbs as two
// reply buttons. Titles stay within the 24 and 20 character provider limits.
export function buildSurveyInteractive(
  responseId: string,
  question: string,
  scale: CsatScale,
): Record<string, unknown> {
  if (scale === 'thumbs') {
    return {
      type: 'button',
      body: { text: question },
      action: {
        buttons: [
          { type: 'reply', reply: { id: csatReplyId(responseId, THUMBS_UP), title: 'Yes, great' } },
          {
            type: 'reply',
            reply: { id: csatReplyId(responseId, THUMBS_DOWN), title: 'Not really' },
          },
        ],
      },
    };
  }
  const rows = [5, 4, 3, 2, 1].map((rating) => ({
    id: csatReplyId(responseId, rating),
    title: `${'*'.repeat(rating)} ${STAR_LABELS[rating]}`,
  }));
  return {
    type: 'list',
    body: { text: question },
    action: { button: 'Rate us', sections: [{ title: 'Your rating', rows }] },
  };
}

export const CSAT_THANK_YOU = 'Thank you for your feedback!';

export function isSatisfied(rating: number): boolean {
  return rating >= 4;
}
