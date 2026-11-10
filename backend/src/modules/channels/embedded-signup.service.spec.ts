import { selectPhoneNumber, sharedWabaIds } from './embedded-signup.service';

const numbers = [
  { phoneNumberId: '111', displayPhoneNumber: '+91 1', verifiedName: 'Acme' },
  { phoneNumberId: '222', displayPhoneNumber: '+91 2' },
];

describe('Embedded Signup selection rules', () => {
  it('collects WABA ids only from the WhatsApp scopes', () => {
    expect(
      sharedWabaIds([
        { scope: 'whatsapp_business_management', targetIds: ['w1', 'w2'] },
        { scope: 'whatsapp_business_messaging', targetIds: ['w2'] },
        { scope: 'business_management', targetIds: ['b9'] },
      ]),
    ).toEqual(['w1', 'w2']);
  });

  it('uses the only phone number or the requested one', () => {
    expect(selectPhoneNumber([numbers[0]]).phoneNumberId).toBe('111');
    expect(selectPhoneNumber(numbers, '222').phoneNumberId).toBe('222');
  });

  it('asks for a selection when several numbers exist and rejects foreign ids', () => {
    expect(() => selectPhoneNumber(numbers)).toThrow(
      expect.objectContaining({ code: 'PHONE_NUMBER_SELECTION_REQUIRED' }),
    );
    expect(() => selectPhoneNumber(numbers, '333')).toThrow(
      expect.objectContaining({ code: 'PHONE_NUMBER_NOT_IN_WABA' }),
    );
    expect(() => selectPhoneNumber([])).toThrow(
      expect.objectContaining({ code: 'PHONE_NUMBER_MISSING' }),
    );
  });
});
