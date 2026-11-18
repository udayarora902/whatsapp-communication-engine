import {
  ContactCard,
  InteractiveHeader,
  RichContent,
} from '../channels/providers/outbound-payload.types';

// Meta Cloud API limits for interactive, commerce, reaction and contacts messages. Kept in one
// table so error messages and tests quote the same numbers.
export const META_LIMITS = {
  body: 1024,
  listBody: 4096,
  header: 60,
  footer: 60,
  buttons: 3,
  buttonTitle: 20,
  buttonId: 256,
  listButton: 20,
  listSections: 10,
  listRows: 10,
  listSectionTitle: 24,
  listRowTitle: 24,
  listRowId: 200,
  listRowDescription: 72,
  ctaDisplayText: 20,
  productSections: 10,
  productItems: 30,
  productSectionTitle: 24,
  flowCta: 20,
  contacts: 20,
} as const;

class Errors {
  readonly items: string[] = [];

  max(path: string, value: string | undefined, limit: number): void {
    if (value !== undefined && [...value].length > limit) {
      this.items.push(`${path} must be at most ${limit} characters (got ${[...value].length})`);
    }
  }

  required(path: string, value: string | undefined, limit: number): void {
    if (!value || value.trim().length === 0) {
      this.items.push(`${path} is required`);
      return;
    }
    this.max(path, value, limit);
  }

  push(message: string): void {
    this.items.push(message);
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function checkHeader(e: Errors, header: InteractiveHeader | undefined): void {
  if (!header) {
    return;
  }
  if (header.type === 'text') {
    e.required('header.text', header.text, META_LIMITS.header);
  } else if (!header.url || !isHttpUrl(header.url) || !header.url.startsWith('https:')) {
    e.push(`header.url must be a public https url for ${header.type} headers`);
  }
}

function duplicates(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((v) => (seen.has(v) ? true : (seen.add(v), false)));
}

function checkContacts(e: Errors, cards: ContactCard[]): void {
  if (cards.length === 0 || cards.length > META_LIMITS.contacts) {
    e.push(`contacts must contain between 1 and ${META_LIMITS.contacts} cards`);
  }
  cards.forEach((card, i) => {
    e.required(`contacts[${i}].name.formattedName`, card.name?.formattedName, 512);
    if (!card.phones?.length && !card.emails?.length) {
      e.push(`contacts[${i}] needs at least one phone or email`);
    }
  });
}

// Pure check run before enqueue. Returns every violation so a client can fix a message in one go.
export function validateRichContent(content: RichContent): string[] {
  const e = new Errors();
  switch (content.kind) {
    case 'buttons': {
      e.required('body', content.body, META_LIMITS.body);
      e.max('footer', content.footer, META_LIMITS.footer);
      checkHeader(e, content.header);
      if (content.buttons.length === 0 || content.buttons.length > META_LIMITS.buttons) {
        e.push(`buttons must contain between 1 and ${META_LIMITS.buttons} reply buttons`);
      }
      content.buttons.forEach((b, i) => {
        e.required(`buttons[${i}].title`, b.title, META_LIMITS.buttonTitle);
        e.required(`buttons[${i}].id`, b.id, META_LIMITS.buttonId);
      });
      duplicates(content.buttons.map((b) => b.id)).forEach((id) =>
        e.push(`button id ${id} is used more than once`),
      );
      duplicates(content.buttons.map((b) => b.title)).forEach((title) =>
        e.push(`button title ${title} is used more than once`),
      );
      break;
    }
    case 'list': {
      e.required('body', content.body, META_LIMITS.listBody);
      e.max('header', content.header, META_LIMITS.header);
      e.max('footer', content.footer, META_LIMITS.footer);
      e.required('buttonText', content.buttonText, META_LIMITS.listButton);
      const sections = content.sections;
      if (sections.length === 0 || sections.length > META_LIMITS.listSections) {
        e.push(`sections must contain between 1 and ${META_LIMITS.listSections} sections`);
      }
      const rows = sections.flatMap((s) => s.rows);
      if (rows.length === 0 || rows.length > META_LIMITS.listRows) {
        e.push(
          `a list must contain between 1 and ${META_LIMITS.listRows} rows in total (got ${rows.length})`,
        );
      }
      sections.forEach((s, i) => {
        if (sections.length > 1) {
          e.required(`sections[${i}].title`, s.title, META_LIMITS.listSectionTitle);
        } else {
          e.max(`sections[${i}].title`, s.title, META_LIMITS.listSectionTitle);
        }
        s.rows.forEach((r, j) => {
          e.required(`sections[${i}].rows[${j}].id`, r.id, META_LIMITS.listRowId);
          e.required(`sections[${i}].rows[${j}].title`, r.title, META_LIMITS.listRowTitle);
          e.max(
            `sections[${i}].rows[${j}].description`,
            r.description,
            META_LIMITS.listRowDescription,
          );
        });
      });
      duplicates(rows.map((r) => r.id)).forEach((id) =>
        e.push(`row id ${id} is used more than once`),
      );
      break;
    }
    case 'cta_url':
      e.required('body', content.body, META_LIMITS.body);
      e.max('footer', content.footer, META_LIMITS.footer);
      checkHeader(e, content.header);
      e.required('displayText', content.displayText, META_LIMITS.ctaDisplayText);
      if (!isHttpUrl(content.url)) {
        e.push('url must be an absolute http or https url');
      }
      break;
    case 'product':
      e.max('body', content.body, META_LIMITS.body);
      e.max('footer', content.footer, META_LIMITS.footer);
      e.required('productRetailerId', content.productRetailerId, 256);
      break;
    case 'product_list': {
      e.required('header', content.header, META_LIMITS.header);
      e.required('body', content.body, META_LIMITS.body);
      e.max('footer', content.footer, META_LIMITS.footer);
      const sections = content.sections;
      if (sections.length === 0 || sections.length > META_LIMITS.productSections) {
        e.push(`sections must contain between 1 and ${META_LIMITS.productSections} sections`);
      }
      const items = sections.flatMap((s) => s.productRetailerIds);
      if (items.length > META_LIMITS.productItems) {
        e.push(
          `a multi product message holds at most ${META_LIMITS.productItems} products (got ${items.length})`,
        );
      }
      sections.forEach((s, i) => {
        e.required(`sections[${i}].title`, s.title, META_LIMITS.productSectionTitle);
        if (s.productRetailerIds.length === 0) {
          e.push(`sections[${i}] must contain at least one product`);
        }
      });
      break;
    }
    case 'catalog':
      e.required('body', content.body, META_LIMITS.body);
      e.max('footer', content.footer, META_LIMITS.footer);
      break;
    case 'location_request':
      e.required('body', content.body, META_LIMITS.body);
      break;
    case 'flow':
      e.required('body', content.body, META_LIMITS.body);
      e.max('header', content.header, META_LIMITS.header);
      e.max('footer', content.footer, META_LIMITS.footer);
      e.required('flowCta', content.flowCta, META_LIMITS.flowCta);
      if (content.flowAction === 'navigate' && !content.screen) {
        e.push('screen is required when flowAction is navigate');
      }
      break;
    case 'reaction':
      if ([...content.emoji].length > 8) {
        e.push('emoji must be a single emoji or an empty string to remove the reaction');
      }
      break;
    case 'contacts':
      checkContacts(e, content.contacts);
      break;
  }
  return e.items;
}
