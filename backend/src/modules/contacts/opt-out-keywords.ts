export const DEFAULT_OPT_OUT_KEYWORDS = ['STOP', 'UNSUBSCRIBE', 'CANCEL'];
export const DEFAULT_OPT_IN_KEYWORDS = ['START', 'SUBSCRIBE'];

export type KeywordIntent = 'opt_out' | 'opt_in' | null;

export interface KeywordSettings {
  optOutKeywords?: string[];
  optInKeywords?: string[];
}

function normalizeText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[\s]+/g, ' ')
    .replace(/[.!?,;:]+$/g, '')
    .trim();
}

function normalizeKeywords(keywords: string[]): Set<string> {
  return new Set(keywords.map((k) => normalizeText(k)).filter((k) => k.length > 0));
}

// The whole inbound message must equal a keyword (ignoring case, surrounding whitespace and
// trailing punctuation). Matching substrings would opt people out when they write sentences such
// as "please do not stop my order".
export function matchKeywordIntent(
  text: string | null | undefined,
  settings: KeywordSettings = {},
): KeywordIntent {
  if (!text) {
    return null;
  }
  const normalized = normalizeText(text);
  if (normalized.length === 0) {
    return null;
  }
  const optOut = normalizeKeywords([
    ...DEFAULT_OPT_OUT_KEYWORDS,
    ...(settings.optOutKeywords ?? []),
  ]);
  if (optOut.has(normalized)) {
    return 'opt_out';
  }
  const optIn = normalizeKeywords([...DEFAULT_OPT_IN_KEYWORDS, ...(settings.optInKeywords ?? [])]);
  if (optIn.has(normalized)) {
    return 'opt_in';
  }
  return null;
}

// Organization settings are untyped JSON, so the arrays are narrowed before use.
export function keywordSettingsFromOrganization(settings: unknown): KeywordSettings {
  if (!settings || typeof settings !== 'object') {
    return {};
  }
  const record = settings as Record<string, unknown>;
  const pick = (key: string): string[] | undefined => {
    const value = record[key];
    return Array.isArray(value)
      ? value.filter((v): v is string => typeof v === 'string')
      : undefined;
  };
  return {
    optOutKeywords: pick('contactsOptOutKeywords'),
    optInKeywords: pick('contactsOptInKeywords'),
  };
}
