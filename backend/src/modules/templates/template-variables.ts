import { TemplateComponentInput } from '../messaging/messaging.contracts';
import { asComponents, ComponentRecord, variablesInText } from './template-components.util';
import { richTemplateErrors } from './template-send.validator';

export { asComponents, variablesInText } from './template-components.util';

export type { ComponentRecord } from './template-components.util';
export { assertTemplateComponentsShape } from './template-components.validator';

// Card level placeholders of carousel templates use card_body and card_button with the card index
// in card, so consumers that only know header, body and button ignore them safely.
export interface TemplateVariable {
  component: 'header' | 'body' | 'button' | 'card_body' | 'card_button';
  name: string;
  index?: number;
  card?: number;
}

// Extracts the placeholders a template expects, grouped by the component that carries them.
// Meta numbers placeholders ({{1}}, {{2}}) but named placeholders are tolerated as well.
export function extractTemplateVariables(components: unknown): TemplateVariable[] {
  const out: TemplateVariable[] = [];
  for (const component of asComponents(components)) {
    const type = component.type?.toUpperCase();
    if (type === 'HEADER' && (component.format ?? 'TEXT').toUpperCase() === 'TEXT') {
      variablesInText(component.text).forEach((name) => out.push({ component: 'header', name }));
    } else if (type === 'BODY') {
      variablesInText(component.text).forEach((name) => out.push({ component: 'body', name }));
    } else if (type === 'BUTTONS') {
      (component.buttons ?? []).forEach((button, index) => {
        variablesInText(button.url).forEach((name) =>
          out.push({ component: 'button', name, index }),
        );
      });
    } else if (type === 'CAROUSEL') {
      out.push(...cardVariables(component));
    }
  }
  return out;
}

function cardVariables(carousel: ComponentRecord): TemplateVariable[] {
  const out: TemplateVariable[] = [];
  (carousel.cards ?? []).forEach((card, cardIndex) => {
    for (const part of asComponents(card.components)) {
      const type = part.type?.toUpperCase();
      if (type === 'BODY') {
        variablesInText(part.text).forEach((name) =>
          out.push({ component: 'card_body', name, card: cardIndex }),
        );
      } else if (type === 'BUTTONS') {
        (part.buttons ?? []).forEach((button, index) => {
          variablesInText(button.url).forEach((name) =>
            out.push({ component: 'card_button', name, card: cardIndex, index }),
          );
        });
      }
    }
  });
  return out;
}

export interface TemplateValidationResult {
  ok: boolean;
  errors: string[];
}

const MEDIA_FORMATS = new Set(['IMAGE', 'VIDEO', 'DOCUMENT']);

// Pure check used before a template message is enqueued. It compares the parameters the caller
// supplies with what the stored components require so Meta error 132000 is caught locally.
export function validateTemplateParameters(
  components: unknown,
  input: TemplateComponentInput[] | undefined,
): TemplateValidationResult {
  const errors: string[] = [];
  const supplied = input ?? [];
  const stored = asComponents(components);
  const bodyExpected = variablesInText(
    stored.find((c) => c.type?.toUpperCase() === 'BODY')?.text,
  ).length;
  const bodyGiven = supplied.find((c) => c.type === 'body')?.parameters.length ?? 0;
  if (bodyExpected !== bodyGiven) {
    errors.push(`Body expects ${bodyExpected} parameter(s) but ${bodyGiven} were provided`);
  }

  const header = stored.find((c) => c.type?.toUpperCase() === 'HEADER');
  const headerGiven = supplied.find((c) => c.type === 'header')?.parameters ?? [];
  const headerFormat = header?.format?.toUpperCase() ?? 'TEXT';
  if (header && MEDIA_FORMATS.has(headerFormat)) {
    const expectedType = headerFormat.toLowerCase();
    if (headerGiven.length !== 1 || headerGiven[0].type !== expectedType) {
      errors.push(`Header expects exactly one ${expectedType} parameter`);
    }
  } else {
    const headerExpected = header ? variablesInText(header.text).length : 0;
    if (headerExpected !== headerGiven.length) {
      errors.push(
        `Header expects ${headerExpected} parameter(s) but ${headerGiven.length} were provided`,
      );
    }
  }

  const buttons = stored.find((c) => c.type?.toUpperCase() === 'BUTTONS')?.buttons ?? [];
  buttons.forEach((button, index) => {
    const needed = variablesInText(button.url).length;
    if (needed === 0) {
      return;
    }
    const given = supplied.find((c) => c.type === 'button' && (c.index ?? 0) === index);
    if (!given || given.parameters.length !== needed) {
      errors.push(`Button ${index} expects ${needed} url parameter(s)`);
    }
  });

  for (const component of supplied) {
    if (component.type === 'button' && (component.index ?? 0) >= Math.max(buttons.length, 1)) {
      errors.push(`Button index ${component.index} does not exist on this template`);
    }
  }
  errors.push(...richTemplateErrors(stored, supplied));
  return { ok: errors.length === 0, errors };
}
