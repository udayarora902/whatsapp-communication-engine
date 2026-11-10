import Handlebars from 'handlebars';

const compiled = new Map<string, Handlebars.TemplateDelegate>();

const runtime = Handlebars.create();
runtime.registerHelper('upper', (v: unknown) => String(v ?? '').toUpperCase());
runtime.registerHelper('lower', (v: unknown) => String(v ?? '').toLowerCase());
runtime.registerHelper('default', (v: unknown, fallback: unknown) => (v ?? fallback) as string);

export function renderTemplate(template: string, context: Record<string, unknown>): string {
  let fn = compiled.get(template);
  if (!fn) {
    fn = runtime.compile(template, { noEscape: true, strict: false });
    if (compiled.size > 2000) {
      compiled.clear();
    }
    compiled.set(template, fn);
  }
  return fn(context);
}

export function extractVariables(template: string): string[] {
  const matches = template.matchAll(/{{\s*([a-zA-Z0-9_.]+)\s*}}/g);
  return Array.from(new Set(Array.from(matches, (m) => m[1])));
}
