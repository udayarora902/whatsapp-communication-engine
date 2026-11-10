import { base32Encode } from './base32';
import { buildOtpauthUri, generateTotp, generateTotpSecret, hotp, verifyTotp } from './totp';
import { generateRecoveryCodes, hashRecoveryCode } from './recovery-codes';

// RFC 6238 appendix B uses the ASCII secret 12345678901234567890 for SHA1.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP', () => {
  it('matches the RFC 4226 HOTP vectors', () => {
    const secret = Buffer.from('12345678901234567890');
    const expected = ['755224', '287082', '359152', '969429', '338314'];
    expected.forEach((code, counter) => expect(hotp(secret, counter)).toBe(code));
  });

  // The RFC lists 8 digit values; the last 6 digits are the 6 digit codes.
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('produces the RFC 6238 value at T=%p', (seconds, eightDigits) => {
    expect(generateTotp(RFC_SECRET, seconds * 1000, 8)).toBe(eightDigits);
    expect(generateTotp(RFC_SECRET, seconds * 1000)).toBe(eightDigits.slice(2));
  });

  it('accepts codes within one step and returns the matched step', () => {
    const now = 1111111111 * 1000;
    const current = Math.floor(1111111111 / 30);
    expect(verifyTotp(RFC_SECRET, generateTotp(RFC_SECRET, now), now)).toBe(current);
    expect(verifyTotp(RFC_SECRET, generateTotp(RFC_SECRET, now - 30000), now)).toBe(current - 1);
    expect(verifyTotp(RFC_SECRET, generateTotp(RFC_SECRET, now + 30000), now)).toBe(current + 1);
  });

  it('rejects codes outside the window and malformed input', () => {
    const now = 1111111111 * 1000;
    expect(verifyTotp(RFC_SECRET, generateTotp(RFC_SECRET, now - 90000), now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '12345', now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, 'abcdef', now)).toBeNull();
  });

  it('generates 160 bit base32 secrets', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  });

  it('builds an otpauth URI with issuer and parameters', () => {
    const uri = buildOtpauthUri('WhatsApp Communication Engine', 'a@b.com', 'ABC');
    expect(uri).toBe(
      'otpauth://totp/WhatsApp%20Communication%20Engine:a%40b.com?secret=ABC&issuer=WhatsApp+Communication+Engine&algorithm=SHA1&digits=6&period=30',
    );
  });
});

describe('recovery codes', () => {
  it('generates ten distinct formatted codes', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    codes.forEach((c) => expect(c).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/));
  });

  it('hashes codes independent of case and separators', () => {
    expect(hashRecoveryCode('ABCDE-FGHJK')).toBe(hashRecoveryCode('abcdefghjk'));
    expect(hashRecoveryCode('abcde-fghjk')).toMatch(/^[0-9a-f]{64}$/);
  });
});
