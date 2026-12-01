import { ValidationDomainError } from '../../common/errors/domain.errors';
import { TemplateComponentInput } from '../messaging/messaging.contracts';
import { asComponents, extractTemplateVariables } from '../templates/template-variables';

// Card level mapping keys. Body and url button placeholders render per contact like every other
// mapping entry; the header entry holds a tenant storage key that is signed once per batch.
export const cardBodyKey = (card: number, name: string) => `card.${card}.body.${name}`;
export const cardButtonKey = (card: number, button: number, name: string) =>
  `card.${card}.button.${button}.${name}`;
export const cardHeaderKey = (card: number) => `card.${card}.header`;

const CARD_HEADER_KEY = /^card\.(\d+)\.header$/;
const CARD_MEDIA = new Map([
  ['IMAGE', 'image'],
  ['VIDEO', 'video'],
] as const);

// Card index to provider media type for every card whose header takes an image or video.
export function carouselMediaCards(components: unknown): Map<number, 'image' | 'video'> {
  const out = new Map<number, 'image' | 'video'>();
  const carousel = asComponents(components).find((c) => c.type?.toUpperCase() === 'CAROUSEL');
  (carousel?.cards ?? []).forEach((card, index) => {
    const header = asComponents(card.components).find((c) => c.type?.toUpperCase() === 'HEADER');
    const media = CARD_MEDIA.get((header?.format ?? '').toUpperCase() as 'IMAGE' | 'VIDEO');
    if (media) {
      out.set(index, media);
    }
  });
  return out;
}

// Storage keys of card headers named in the mapping, keyed by card index. Keys for cards that do
// not take media are ignored so a stale mapping cannot sign unrelated files.
export function carouselHeaderKeys(
  components: unknown,
  mapping: Record<string, unknown>,
): Map<number, string> {
  const media = carouselMediaCards(components);
  const out = new Map<number, string>();
  for (const [key, value] of Object.entries(mapping)) {
    const match = CARD_HEADER_KEY.exec(key);
    const card = match ? Number(match[1]) : -1;
    if (media.has(card) && typeof value === 'string' && value.trim()) {
      out.set(card, value.trim());
    }
  }
  return out;
}

// Card header entries name files in tenant storage. Rejecting foreign keys when the campaign is
// saved keeps a bad mapping from failing every batch later at signing time.
export function assertCardHeaderKeys(
  organizationId: string,
  mapping: Record<string, unknown> | undefined,
): void {
  const invalid = Object.entries(mapping ?? {})
    .filter(([key]) => CARD_HEADER_KEY.test(key))
    .filter(([, value]) => typeof value !== 'string' || !value.startsWith(`${organizationId}/`))
    .map(([key]) => key);
  if (invalid.length > 0) {
    throw new ValidationDomainError(
      'Carousel card headers must be storage keys of this organization',
      {
        keys: invalid,
      },
    );
  }
}

const byPosition = (names: string[]) => {
  const unique = Array.from(new Set(names));
  return unique.every((n) => /^\d+$/.test(n))
    ? unique.sort((a, b) => Number(a) - Number(b))
    : unique;
};

// Builds the carousel component with one entry per stored card. Every card is emitted, even one
// without placeholders, because Meta and the send validator expect the full card list. A missing
// header URL leaves the header out so the validator reports it instead of sending a broken card.
export function buildCarouselComponent(
  components: unknown,
  rendered: Record<string, string>,
  cardMediaUrls: Record<number, string>,
): TemplateComponentInput | null {
  const carousel = asComponents(components).find((c) => c.type?.toUpperCase() === 'CAROUSEL');
  if (!carousel) {
    return null;
  }
  const variables = extractTemplateVariables(components);
  const media = carouselMediaCards(components);
  const cards = (carousel.cards ?? []).map((_, cardIndex) => {
    const parts: TemplateComponentInput[] = [];
    const mediaType = media.get(cardIndex);
    const url = cardMediaUrls[cardIndex];
    if (mediaType && url) {
      parts.push({ type: 'header', parameters: [{ type: mediaType, value: url }] });
    }
    const mine = variables.filter((v) => v.card === cardIndex);
    const body = byPosition(mine.filter((v) => v.component === 'card_body').map((v) => v.name));
    if (body.length > 0) {
      parts.push({
        type: 'body',
        parameters: body.map((name) => ({
          type: 'text' as const,
          value: rendered[cardBodyKey(cardIndex, name)] ?? '',
        })),
      });
    }
    const buttons = new Map<number, string[]>();
    for (const v of mine.filter((x) => x.component === 'card_button')) {
      buttons.set(v.index ?? 0, [...(buttons.get(v.index ?? 0) ?? []), v.name]);
    }
    for (const [index, names] of [...buttons].sort((a, b) => a[0] - b[0])) {
      parts.push({
        type: 'button',
        subType: 'url',
        index,
        parameters: byPosition(names).map((name) => ({
          type: 'text' as const,
          value: rendered[cardButtonKey(cardIndex, index, name)] ?? '',
        })),
      });
    }
    return { cardIndex, components: parts };
  });
  return { type: 'carousel', parameters: [], cards };
}
