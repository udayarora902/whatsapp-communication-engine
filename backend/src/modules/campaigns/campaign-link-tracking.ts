import { TemplateComponentInput } from '../messaging/messaging.contracts';

// A template URL button with a dynamic suffix is sent by Meta as the approved base URL followed by
// the parameter. A tracked short link can only stand in for the parameter when that parameter is a
// complete URL, which is the case for buttons whose approved URL is just "{{1}}". Suffix values
// such as "summer-sale" or "?code=X" are left untouched because rewriting them would corrupt the
// final link, so those clicks are not tracked.
export function isCompleteUrl(value: string | undefined | null): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed !== value || !/^https?:\/\/\S+$/i.test(trimmed)) {
    return false;
  }
  try {
    const url = new URL(trimmed);
    return url.hostname.length > 0 && (url.hostname.includes('.') || url.hostname === 'localhost');
  } catch {
    return false;
  }
}

export interface UrlParameterRef {
  componentIndex: number;
  parameterIndex: number;
  value: string;
}

// Finds URL button parameters whose value can be replaced by a tracked link.
export function trackableButtonParameters(
  components: TemplateComponentInput[] | undefined,
): UrlParameterRef[] {
  const out: UrlParameterRef[] = [];
  (components ?? []).forEach((component, componentIndex) => {
    if (component.type !== 'button' || (component.subType ?? 'url') !== 'url') {
      return;
    }
    component.parameters.forEach((parameter, parameterIndex) => {
      if (parameter.type === 'text' && isCompleteUrl(parameter.value)) {
        out.push({ componentIndex, parameterIndex, value: parameter.value });
      }
    });
  });
  return out;
}
