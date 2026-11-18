import { SamlValidationError } from './saml-errors';
import { XmlElement } from './xml-parser';
import { attribute, childElements, NS, textContent } from './xml-query';

export interface SubjectExpectations {
  spEntityId: string;
  acsUrl: string;
  inResponseTo: string;
  nowMs: number;
  skewMs: number;
}

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const BEARER = 'urn:oasis:names:tc:SAML:2.0:cm:bearer';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const EMAIL_ATTRIBUTE_NAMES = [
  'email',
  'mail',
  'emailaddress',
  'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress',
  'urn:oid:0.9.2342.19200300.100.1.3',
];
const NAME_ATTRIBUTE_NAMES = [
  'displayname',
  'name',
  'http://schemas.microsoft.com/identity/claims/displayname',
];

export function parseInstant(value: string | undefined, label: string): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = INSTANT.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(parsed)) {
    throw new SamlValidationError('MALFORMED', `${label} is not a valid instant`);
  }
  return parsed;
}

function one(parent: XmlElement, localName: string, required: boolean): XmlElement | null {
  const matches = childElements(parent, NS.assertion, localName);
  if (matches.length > 1 || (required && matches.length === 0)) {
    throw new SamlValidationError('MALFORMED', `Expected exactly one ${localName}`);
  }
  return matches[0] ?? null;
}

// Checks the validity window with clock skew in both directions.
export function assertWindow(
  notBefore: number | undefined,
  notOnOrAfter: number | undefined,
  nowMs: number,
  skewMs: number,
): void {
  if (notBefore !== undefined && nowMs + skewMs < notBefore) {
    throw new SamlValidationError('NOT_YET_VALID', 'The assertion is not valid yet');
  }
  if (notOnOrAfter !== undefined && nowMs - skewMs >= notOnOrAfter) {
    throw new SamlValidationError('EXPIRED', 'The assertion has expired');
  }
}

export function checkConditions(assertion: XmlElement, exp: SubjectExpectations): number {
  const conditions = one(assertion, 'Conditions', true) as XmlElement;
  const notBefore = parseInstant(attribute(conditions, 'NotBefore'), 'NotBefore');
  const notOnOrAfter = parseInstant(attribute(conditions, 'NotOnOrAfter'), 'NotOnOrAfter');
  assertWindow(notBefore, notOnOrAfter, exp.nowMs, exp.skewMs);
  const restrictions = childElements(conditions, NS.assertion, 'AudienceRestriction');
  if (restrictions.length === 0) {
    throw new SamlValidationError('AUDIENCE_MISMATCH', 'The assertion has no audience');
  }
  for (const restriction of restrictions) {
    const audiences = childElements(restriction, NS.assertion, 'Audience').map((a) =>
      textContent(a).trim(),
    );
    if (!audiences.includes(exp.spEntityId)) {
      throw new SamlValidationError('AUDIENCE_MISMATCH', 'The assertion is for another audience');
    }
  }
  return notOnOrAfter ?? exp.nowMs + 5 * 60 * 1000;
}

export interface SubjectResult {
  nameId: string;
  nameIdFormat?: string;
  expiresAtMs?: number;
}

// At least one bearer SubjectConfirmation must name this ACS as recipient, answer the stored
// request and still be valid. Confirmations that fail are ignored, as the profile allows.
export function checkSubject(assertion: XmlElement, exp: SubjectExpectations): SubjectResult {
  const subject = one(assertion, 'Subject', true) as XmlElement;
  const nameIdEl = one(subject, 'NameID', false);
  const nameId = nameIdEl ? textContent(nameIdEl).trim() : '';
  if (!nameId) {
    throw new SamlValidationError('SUBJECT_MISSING', 'The assertion has no NameID');
  }
  let lastFailure: SamlValidationError | null = null;
  for (const confirmation of childElements(subject, NS.assertion, 'SubjectConfirmation')) {
    if (attribute(confirmation, 'Method') !== BEARER) {
      continue;
    }
    const data = one(confirmation, 'SubjectConfirmationData', false);
    if (!data) {
      continue;
    }
    try {
      if (attribute(data, 'Recipient') !== exp.acsUrl) {
        throw new SamlValidationError(
          'RECIPIENT_MISMATCH',
          'The assertion names another recipient',
        );
      }
      if (attribute(data, 'InResponseTo') !== exp.inResponseTo) {
        throw new SamlValidationError('IN_RESPONSE_TO_MISMATCH', 'InResponseTo does not match');
      }
      if (attribute(data, 'NotBefore') !== undefined) {
        throw new SamlValidationError('MALFORMED', 'Bearer confirmations must not set NotBefore');
      }
      const notOnOrAfter = parseInstant(attribute(data, 'NotOnOrAfter'), 'NotOnOrAfter');
      if (notOnOrAfter === undefined) {
        throw new SamlValidationError('MALFORMED', 'Bearer confirmations need NotOnOrAfter');
      }
      assertWindow(undefined, notOnOrAfter, exp.nowMs, exp.skewMs);
      return {
        nameId,
        nameIdFormat: nameIdEl ? attribute(nameIdEl, 'Format') : undefined,
        expiresAtMs: notOnOrAfter,
      };
    } catch (error) {
      lastFailure = error as SamlValidationError;
    }
  }
  throw lastFailure ?? new SamlValidationError('SUBJECT_MISSING', 'No bearer confirmation found');
}

export function readAttributes(assertion: XmlElement): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const statement of childElements(assertion, NS.assertion, 'AttributeStatement')) {
    for (const attr of childElements(statement, NS.assertion, 'Attribute')) {
      const name = (attribute(attr, 'Name') ?? '').toLowerCase();
      const values = childElements(attr, NS.assertion, 'AttributeValue').map((v) =>
        textContent(v).trim(),
      );
      result.set(name, [...(result.get(name) ?? []), ...values]);
    }
  }
  return result;
}

export function pickEmail(
  attributes: Map<string, string[]>,
  subject: SubjectResult,
  configured?: string,
): string {
  const names = configured ? [configured.toLowerCase()] : EMAIL_ATTRIBUTE_NAMES;
  for (const name of names) {
    const value = attributes.get(name)?.find((v) => EMAIL.test(v));
    if (value) {
      return value.toLowerCase();
    }
  }
  if (!configured && EMAIL.test(subject.nameId)) {
    return subject.nameId.toLowerCase();
  }
  throw new SamlValidationError('EMAIL_MISSING', 'The assertion carries no email address');
}

export function pickFullName(attributes: Map<string, string[]>): string | undefined {
  for (const name of NAME_ATTRIBUTE_NAMES) {
    const value = attributes.get(name)?.[0];
    if (value) {
      return value.slice(0, 200);
    }
  }
  return undefined;
}
