import { cooldownBucket, cooldownSeconds } from './automation-guard';
import {
  buildSurveyInteractive,
  csatJobId,
  csatReplyId,
  isCsatReplyId,
  parseCsatReplyId,
} from './csat';

const ID = '3f1c2b9a-8d7e-4c6b-9a5f-1e2d3c4b5a69';

describe('csat helpers', () => {
  it('round trips reply ids', () => {
    expect(parseCsatReplyId(csatReplyId(ID, 4))).toEqual({ responseId: ID, rating: 4 });
    expect(parseCsatReplyId(` csat:${ID.toUpperCase()}:1 `)).toEqual({ responseId: ID, rating: 1 });
    expect(isCsatReplyId(csatReplyId(ID, 5))).toBe(true);
  });

  it.each([
    null,
    '',
    'csat:not-a-uuid:3',
    `csat:${ID}:0`,
    `csat:${ID}:6`,
    `csat:${ID}:3:extra`,
    `survey:${ID}:3`,
  ])('rejects %p', (value) => {
    expect(parseCsatReplyId(value)).toBeNull();
  });

  it('builds a three part job id', () => {
    const id = csatJobId(ID, new Date(1_700_000_000_000));
    expect(id).toBe(`csat:${ID}:1700000000000`);
    expect(id.split(':')).toHaveLength(3);
  });

  it('builds a five row list for stars and two buttons for thumbs', () => {
    const stars = buildSurveyInteractive(ID, 'How did we do?', 'stars_5') as {
      type: string;
      action: { sections: Array<{ rows: Array<{ id: string; title: string }> }> };
    };
    expect(stars.type).toBe('list');
    const rows = stars.action.sections[0].rows;
    expect(rows.map((r) => parseCsatReplyId(r.id)?.rating)).toEqual([5, 4, 3, 2, 1]);
    expect(rows.every((r) => r.title.length <= 24)).toBe(true);
    const thumbs = buildSurveyInteractive(ID, 'Happy?', 'thumbs') as {
      type: string;
      action: { buttons: Array<{ reply: { id: string; title: string } }> };
    };
    expect(thumbs.type).toBe('button');
    expect(thumbs.action.buttons.map((b) => parseCsatReplyId(b.reply.id)?.rating)).toEqual([5, 1]);
    expect(thumbs.action.buttons.every((b) => b.reply.title.length <= 20)).toBe(true);
  });
});

describe('cooldown helpers', () => {
  it('keeps instants in the same window in the same bucket', () => {
    const start = new Date(Date.UTC(2026, 11, 2, 8, 0));
    const later = new Date(start.getTime() + 239 * 60_000);
    const next = new Date(start.getTime() + 240 * 60_000);
    expect(cooldownBucket(start, 240)).toBe(cooldownBucket(later, 240));
    expect(cooldownBucket(next, 240)).toBe(cooldownBucket(start, 240) + 1);
  });

  it('never divides by zero and converts minutes to seconds', () => {
    expect(Number.isFinite(cooldownBucket(new Date(), 0))).toBe(true);
    expect(cooldownSeconds(240)).toBe(14400);
    expect(cooldownSeconds(0)).toBe(1);
  });
});
