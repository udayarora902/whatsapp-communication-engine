import { hashIp, isBotUserAgent, truncate } from './click-utils';

describe('isBotUserAgent', () => {
  it.each([
    'WhatsApp/2.23.20.0 A',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'Facebot',
    'Twitterbot/1.0',
    'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
    'TelegramBot (like TwitterBot)',
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
    'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
  ])('flags %s', (ua) => {
    expect(isBotUserAgent(ua)).toBe(true);
  });

  it('treats real browsers and missing agents as humans', () => {
    expect(
      isBotUserAgent(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      ),
    ).toBe(false);
    expect(
      isBotUserAgent('Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36'),
    ).toBe(false);
    expect(isBotUserAgent(undefined)).toBe(false);
  });
});

describe('hashIp', () => {
  it('is deterministic per salt and never returns the raw address', () => {
    const a = hashIp('203.0.113.9', 'salt-a');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toContain('203.0.113.9');
    expect(hashIp('::ffff:203.0.113.9', 'salt-a')).toBe(a);
    expect(hashIp('203.0.113.9', 'salt-b')).not.toBe(a);
    expect(hashIp(undefined, 'salt-a')).toBeNull();
  });

  it('truncates long header values', () => {
    expect(truncate('x'.repeat(10), 4)).toBe('xxxx');
    expect(truncate('', 4)).toBeNull();
  });
});
