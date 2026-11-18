import { TemplateComponentInput, TemplateParameterInput } from '../messaging/messaging.contracts';
import { asComponents, ComponentRecord, variablesInText } from './template-components.util';

const CARD_MEDIA = new Set(['IMAGE', 'VIDEO']);

function upper(value: string | undefined): string {
  return (value ?? '').toUpperCase();
}

function buttonAt(supplied: TemplateComponentInput[], index: number) {
  return supplied.find((c) => c.type === 'button' && (c.index ?? 0) === index);
}

function firstParam(
  component: TemplateComponentInput | undefined,
): TemplateParameterInput | undefined {
  return component?.parameters[0];
}

// Send time checks for the newer template kinds: limited time offers, copy code, catalog, multi
// product and flow buttons, and carousels. They complement the header, body and url button checks
// in validateTemplateParameters.
export function richTemplateErrors(
  stored: ComponentRecord[],
  supplied: TemplateComponentInput[],
): string[] {
  const errors: string[] = [];
  const offer = stored.find((c) => upper(c.type) === 'LIMITED_TIME_OFFER');
  if (offer?.limited_time_offer?.has_expiration === true) {
    const given = supplied.find((c) => c.type === 'limited_time_offer');
    const param = firstParam(given);
    if (!param || param.type !== 'limited_time_offer' || !(Number(param.value) > 0)) {
      errors.push('Limited time offer expects one limited_time_offer parameter with expiry in ms');
    }
  }
  const buttons = stored.find((c) => upper(c.type) === 'BUTTONS')?.buttons ?? [];
  buttons.forEach((button, index) => {
    const type = upper(button.type);
    const param = firstParam(buttonAt(supplied, index));
    if (type === 'COPY_CODE' && (param?.type !== 'coupon_code' || !param.value)) {
      errors.push(`Button ${index} expects a coupon_code parameter`);
    }
    // Flow buttons work without parameters (Meta then uses the token "unused"); catalog and multi
    // product buttons always need the action parameter.
    const actionRequired = type === 'CATALOG' || type === 'MPM';
    if ((actionRequired || (type === 'FLOW' && param)) && param?.type !== 'action') {
      errors.push(`Button ${index} expects an action parameter`);
    } else if (type === 'MPM') {
      const action = param?.action;
      if (!action?.thumbnailProductRetailerId || !action.sections?.length) {
        errors.push(`Button ${index} expects thumbnailProductRetailerId and sections`);
      }
    }
  });
  const carousel = stored.find((c) => upper(c.type) === 'CAROUSEL');
  if (carousel) {
    errors.push(
      ...carouselErrors(
        carousel,
        supplied.find((c) => c.type === 'carousel'),
      ),
    );
  }
  return Array.from(new Set(errors));
}

function carouselErrors(
  carousel: ComponentRecord,
  given: TemplateComponentInput | undefined,
): string[] {
  const storedCards = carousel.cards ?? [];
  const cards = given?.cards ?? [];
  if (cards.length !== storedCards.length) {
    return [`Carousel expects ${storedCards.length} card(s) but ${cards.length} were provided`];
  }
  const errors: string[] = [];
  storedCards.forEach((card, cardIndex) => {
    const input = cards.find((c) => c.cardIndex === cardIndex);
    if (!input) {
      errors.push(`Carousel card ${cardIndex} is missing`);
      return;
    }
    const parts = asComponents(card.components);
    const where = `Carousel card ${cardIndex}`;
    const format = upper(parts.find((c) => upper(c.type) === 'HEADER')?.format);
    const header = firstParam(input.components.find((c) => c.type === 'header'));
    if (CARD_MEDIA.has(format) && header?.type !== format.toLowerCase()) {
      errors.push(`${where} header expects one ${format.toLowerCase()} parameter`);
    }
    if (format === 'PRODUCT' && header?.type !== 'product') {
      errors.push(`${where} header expects one product parameter`);
    }
    const bodyExpected = variablesInText(parts.find((c) => upper(c.type) === 'BODY')?.text).length;
    const bodyGiven = input.components.find((c) => c.type === 'body')?.parameters.length ?? 0;
    if (bodyExpected !== bodyGiven) {
      errors.push(
        `${where} body expects ${bodyExpected} parameter(s) but ${bodyGiven} were provided`,
      );
    }
    const buttons = parts.find((c) => upper(c.type) === 'BUTTONS')?.buttons ?? [];
    buttons.forEach((button, index) => {
      const needed = variablesInText(button.url).length;
      const supplied = buttonAt(input.components, index);
      if (needed > 0 && supplied?.parameters.length !== needed) {
        errors.push(`${where} button ${index} expects ${needed} url parameter(s)`);
      }
    });
  });
  return errors;
}
