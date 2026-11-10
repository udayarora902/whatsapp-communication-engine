export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export type TemplateVars = Record<string, unknown>;

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function str(vars: TemplateVars, key: string, fallback = ''): string {
  const value = vars[key];
  return value === undefined || value === null ? fallback : String(value);
}

// Shared chrome so every email looks the same. Paragraphs are already escaped by the caller.
export function layout(
  title: string,
  paragraphs: string[],
  cta?: { label: string; url: string },
): string {
  const body = paragraphs.map((p) => `<p style="margin:0 0 12px 0;">${p}</p>`).join('');
  const button = cta
    ? `<p style="margin:20px 0;"><a href="${escapeHtml(cta.url)}" style="background:#128C7E;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none;">${escapeHtml(cta.label)}</a></p>`
    : '';
  return [
    '<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#1f2933;background:#f5f7fa;padding:24px;">',
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:24px;">',
    `<h1 style="font-size:20px;margin:0 0 16px 0;">${escapeHtml(title)}</h1>`,
    body,
    button,
    '<p style="color:#7b8794;font-size:12px;margin-top:24px;">Sent by WhatsApp Communication Engine</p>',
    '</div></body></html>',
  ].join('');
}

export function plain(paragraphs: string[], cta?: { label: string; url: string }): string {
  const lines = [...paragraphs];
  if (cta) {
    lines.push(`${cta.label}: ${cta.url}`);
  }
  return lines.join('\n\n');
}
