// Provider neutral outbound shapes. Ids inside these payloads are already provider ids (Meta
// catalog id, Meta flow id, provider message id); the messaging domain resolves internal ids
// before a payload reaches an adapter.

export type OutboundMediaKind = 'image' | 'video' | 'document' | 'audio' | 'sticker';

export interface TemplateActionParameter {
  flowToken?: string;
  flowActionData?: Record<string, unknown>;
  thumbnailProductRetailerId?: string;
  sections?: Array<{ title: string; productRetailerIds: string[] }>;
}

export interface OutboundTemplateParameter {
  type: string;
  value: string;
  action?: TemplateActionParameter;
  // Carousel product cards reference a catalog product instead of header media.
  product?: { catalogId: string; productRetailerId: string };
}

export interface OutboundTemplateCard {
  cardIndex: number;
  components: OutboundTemplateComponent[];
}

export interface OutboundTemplateComponent {
  type: 'header' | 'body' | 'button' | 'carousel' | 'limited_time_offer';
  subType?: string;
  index?: number;
  parameters: OutboundTemplateParameter[];
  cards?: OutboundTemplateCard[];
}

export interface InteractiveHeader {
  type: 'text' | 'image' | 'video' | 'document';
  text?: string;
  url?: string;
  filename?: string;
}

export interface ContactCard {
  name: {
    formattedName: string;
    firstName?: string;
    lastName?: string;
    middleName?: string;
    prefix?: string;
    suffix?: string;
  };
  phones?: Array<{ phone: string; type?: string; waId?: string }>;
  emails?: Array<{ email: string; type?: string }>;
  org?: { company?: string; department?: string; title?: string };
  urls?: Array<{ url: string; type?: string }>;
  addresses?: Array<{
    street?: string;
    city?: string;
    state?: string;
    zip?: string;
    country?: string;
    countryCode?: string;
    type?: string;
  }>;
  birthday?: string;
}

export interface ButtonsContent {
  kind: 'buttons';
  body: string;
  header?: InteractiveHeader;
  footer?: string;
  buttons: Array<{ id: string; title: string }>;
}

export interface ListContent {
  kind: 'list';
  body: string;
  header?: string;
  footer?: string;
  buttonText: string;
  sections: Array<{
    title?: string;
    rows: Array<{ id: string; title: string; description?: string }>;
  }>;
}

export interface CtaUrlContent {
  kind: 'cta_url';
  body: string;
  header?: InteractiveHeader;
  footer?: string;
  displayText: string;
  url: string;
}

export interface ProductContent {
  kind: 'product';
  catalogId: string;
  productRetailerId: string;
  body?: string;
  footer?: string;
}

export interface ProductListContent {
  kind: 'product_list';
  catalogId: string;
  header: string;
  body: string;
  footer?: string;
  sections: Array<{ title: string; productRetailerIds: string[] }>;
}

export interface CatalogContent {
  kind: 'catalog';
  body: string;
  footer?: string;
  thumbnailProductRetailerId?: string;
}

export interface LocationRequestContent {
  kind: 'location_request';
  body: string;
}

export interface FlowContent {
  kind: 'flow';
  flowId: string;
  flowCta: string;
  flowToken: string;
  body: string;
  header?: string;
  footer?: string;
  // Draft flows can be sent for testing only; Meta requires mode draft for them.
  mode?: 'draft' | 'published';
  flowAction: 'navigate' | 'data_exchange';
  screen?: string;
  data?: Record<string, unknown>;
}

export interface ReactionContent {
  kind: 'reaction';
  messageId: string;
  emoji: string;
}

export interface ContactsContent {
  kind: 'contacts';
  contacts: ContactCard[];
}

export type RichContent =
  | ButtonsContent
  | ListContent
  | CtaUrlContent
  | ProductContent
  | ProductListContent
  | CatalogContent
  | LocationRequestContent
  | FlowContent
  | ReactionContent
  | ContactsContent;

export type RichContentKind = RichContent['kind'];

export type OutboundPayload =
  | { type: 'text'; to: string; text: string; previewUrl?: boolean }
  | {
      type: 'template';
      to: string;
      name: string;
      language: string;
      components?: OutboundTemplateComponent[];
    }
  | {
      type: 'media';
      to: string;
      mediaType: OutboundMediaKind;
      url: string;
      caption?: string;
      filename?: string;
    }
  | { type: 'interactive'; to: string; interactive: Record<string, unknown> }
  | {
      type: 'location';
      to: string;
      latitude: number;
      longitude: number;
      name?: string;
      address?: string;
    }
  | { type: 'rich'; to: string; content: RichContent };
