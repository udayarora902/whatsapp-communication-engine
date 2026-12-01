import {
  attributionWindow,
  DEFAULT_CLICK_WINDOW_DAYS,
  pickLastClick,
  readAdWindowDays,
  readAttributionSettings,
  toMinorUnits,
} from './attribution';

const DAY = 86_400_000;

describe('readAttributionSettings', () => {
  it('defaults to a seven day last click window', () => {
    expect(readAttributionSettings(null)).toEqual({ clickWindowDays: 7, model: 'last_click' });
    expect(readAttributionSettings({ attribution: 'x' }).clickWindowDays).toBe(
      DEFAULT_CLICK_WINDOW_DAYS,
    );
  });

  it('reads, floors and clamps the configured window', () => {
    expect(readAttributionSettings({ attribution: { clickWindowDays: 3 } }).clickWindowDays).toBe(
      3,
    );
    expect(readAttributionSettings({ attribution: { clickWindowDays: 2.7 } }).clickWindowDays).toBe(
      2,
    );
    expect(readAttributionSettings({ attribution: { clickWindowDays: 0.4 } }).clickWindowDays).toBe(
      1,
    );
    expect(readAttributionSettings({ attribution: { clickWindowDays: 900 } }).clickWindowDays).toBe(
      90,
    );
    expect(readAttributionSettings({ attribution: { clickWindowDays: -1 } }).clickWindowDays).toBe(
      7,
    );
    expect(readAttributionSettings({ attribution: { model: 'linear' } }).model).toBe('last_click');
  });
});

describe('pickLastClick', () => {
  const orderAt = new Date('2026-12-02T12:00:00Z');
  const at = (daysBefore: number) => new Date(orderAt.getTime() - daysBefore * DAY);

  it('chooses the most recent human campaign click inside the window', () => {
    const clicks = [
      { id: 'old', campaignId: 'c1', clickedAt: at(6), isBot: false },
      { id: 'new', campaignId: 'c2', clickedAt: at(1), isBot: false },
      { id: 'bot', campaignId: 'c3', clickedAt: at(0.1), isBot: true },
      { id: 'plain', campaignId: null, clickedAt: at(0.2), isBot: false },
    ];
    expect(pickLastClick(clicks, orderAt, 7)?.id).toBe('new');
  });

  it('ignores clicks outside the window and clicks after the order', () => {
    const clicks = [
      { id: 'stale', campaignId: 'c1', clickedAt: at(8), isBot: false },
      { id: 'future', campaignId: 'c1', clickedAt: at(-1), isBot: false },
    ];
    expect(pickLastClick(clicks, orderAt, 7)).toBeNull();
    expect(pickLastClick(clicks, orderAt, 10)?.id).toBe('stale');
  });

  it('computes the window ending at the order time', () => {
    const w = attributionWindow(orderAt, 7);
    expect(w.to).toEqual(orderAt);
    expect(orderAt.getTime() - w.from.getTime()).toBe(7 * DAY);
  });
});

describe('toMinorUnits', () => {
  it('converts major unit amounts to integer hundredths', () => {
    expect(toMinorUnits(1499.99)).toBe(149999);
    expect(toMinorUnits('1,250.50')).toBe(125050);
    expect(toMinorUnits(0.1 + 0.2)).toBe(30);
  });

  it('rejects missing, zero, negative and absurd amounts', () => {
    expect(toMinorUnits(undefined)).toBeNull();
    expect(toMinorUnits(0)).toBeNull();
    expect(toMinorUnits(-5)).toBeNull();
    expect(toMinorUnits(1e12)).toBeNull();
  });
});

describe('readAdWindowDays', () => {
  it('defaults to seven days and reads, floors and clamps the ad window', () => {
    expect(readAdWindowDays(null)).toBe(7);
    expect(readAdWindowDays({ attribution: { clickWindowDays: 3 } })).toBe(7);
    expect(readAdWindowDays({ attribution: { adWindowDays: 14.9 } })).toBe(14);
    expect(readAdWindowDays({ attribution: { adWindowDays: 0.2 } })).toBe(1);
    expect(readAdWindowDays({ attribution: { adWindowDays: 500 } })).toBe(90);
    expect(readAdWindowDays({ attribution: { adWindowDays: -1 } })).toBe(7);
  });
});
