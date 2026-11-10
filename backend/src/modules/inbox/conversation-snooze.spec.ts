import { readSnoozedUntil } from './conversation-snooze.service';

describe('readSnoozedUntil', () => {
  it('prefers the column and falls back to the legacy metadata key', () => {
    const column = new Date('2026-01-01T10:00:00Z');
    expect(readSnoozedUntil({ snoozedUntil: column, metadata: { snoozedUntil: 'x' } })).toBe(
      column,
    );
    expect(
      readSnoozedUntil({ snoozedUntil: null, metadata: { snoozedUntil: '2026-01-02T00:00:00Z' } }),
    ).toEqual(new Date('2026-01-02T00:00:00Z'));
  });

  it('ignores missing or corrupt legacy values', () => {
    expect(readSnoozedUntil({ snoozedUntil: null, metadata: {} })).toBeNull();
    expect(readSnoozedUntil({ snoozedUntil: null, metadata: { snoozedUntil: 'soon' } })).toBeNull();
    expect(readSnoozedUntil({ snoozedUntil: null, metadata: null })).toBeNull();
  });
});
