// Local checks for the Flow JSON editor. They catch syntax and the structural mistakes the API
// rejects, with a line number for parse errors; Meta's own validation runs on sync.

export const FLOW_CATEGORIES = ['SIGN_UP', 'SIGN_IN', 'APPOINTMENT_BOOKING', 'LEAD_GENERATION', 'CONTACT_US', 'CUSTOMER_SUPPORT', 'SURVEY', 'OTHER'] as const;

export const STARTER_FLOW = JSON.stringify(
  {
    version: '6.0',
    screens: [
      {
        id: 'WELCOME',
        title: 'Tell us about you',
        terminal: true,
        layout: {
          type: 'SingleColumnLayout',
          children: [
            { type: 'TextInput', name: 'full_name', label: 'Full name', required: true },
            { type: 'Footer', label: 'Submit', 'on-click-action': { name: 'complete', payload: { full_name: '${form.full_name}' } } },
          ],
        },
      },
    ],
  },
  null,
  2,
);

function lineOf(text: string, message: string): string {
  const pos = /position (\d+)/.exec(message)?.[1];
  if (!pos) return message;
  const line = text.slice(0, Number(pos)).split('\n').length;
  return `${message.replace(/ in JSON at position \d+.*$/, '')} on line ${line}`;
}

export function checkFlowJson(text: string): { value: Record<string, unknown> | null; errors: string[] } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return { value: null, errors: [lineOf(text, (e as Error).message)] };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { value: null, errors: ['The definition must be a JSON object'] };
  const def = value as Record<string, unknown>;
  const errors: string[] = [];
  if (typeof def.version !== 'string' || !/^\d+\.\d+$/.test(def.version)) errors.push('version must be a string such as "6.0"');
  const screens = def.screens;
  if (!Array.isArray(screens) || screens.length === 0) {
    errors.push('screens must be a non empty array');
  } else {
    const ids = new Set<string>();
    let terminal = false;
    screens.forEach((s: unknown, i) => {
      const screen = (s ?? {}) as Record<string, unknown>;
      const id = typeof screen.id === 'string' ? screen.id : '';
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(id)) errors.push(`screens[${i}].id must start with a letter and use letters, digits or underscores`);
      else if (ids.has(id)) errors.push(`screens[${i}].id ${id} is used twice`);
      ids.add(id);
      if (screen.terminal === true) terminal = true;
      const layout = screen.layout as { type?: unknown; children?: unknown } | undefined;
      if (!layout || typeof layout.type !== 'string') errors.push(`screens[${i}].layout needs a type`);
      else if (!Array.isArray(layout.children) || layout.children.length === 0) errors.push(`screens[${i}].layout.children must not be empty`);
    });
    if (!terminal) errors.push('At least one screen must have "terminal": true');
  }
  return { value: def, errors };
}
