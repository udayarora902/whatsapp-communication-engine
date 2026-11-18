import { ContactCard, InteractiveHeader, RichContent } from '../provider.interface';

type Json = Record<string, unknown>;

// Drops undefined keys so request bodies match Meta examples exactly and stay readable in logs.
export function compact<T extends Json>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

function text(value: string | undefined): Json | undefined {
  return value === undefined ? undefined : { text: value };
}

function header(value: InteractiveHeader | undefined): Json | undefined {
  if (!value) {
    return undefined;
  }
  if (value.type === 'text') {
    return { type: 'text', text: value.text ?? '' };
  }
  const media = compact({
    link: value.url,
    filename: value.type === 'document' ? value.filename : undefined,
  });
  return { type: value.type, [value.type]: media };
}

function textHeader(value: string | undefined): Json | undefined {
  return value === undefined ? undefined : { type: 'text', text: value };
}

function interactive(body: Json): Json {
  return { type: 'interactive', interactive: compact(body) };
}

function contactCard(card: ContactCard): Json {
  return compact({
    name: compact({
      formatted_name: card.name.formattedName,
      first_name: card.name.firstName,
      last_name: card.name.lastName,
      middle_name: card.name.middleName,
      prefix: card.name.prefix,
      suffix: card.name.suffix,
    }),
    phones: card.phones?.map((p) => compact({ phone: p.phone, type: p.type, wa_id: p.waId })),
    emails: card.emails?.map((e) => compact({ email: e.email, type: e.type })),
    org: card.org
      ? compact({
          company: card.org.company,
          department: card.org.department,
          title: card.org.title,
        })
      : undefined,
    urls: card.urls?.map((u) => compact({ url: u.url, type: u.type })),
    addresses: card.addresses?.map((a) =>
      compact({
        street: a.street,
        city: a.city,
        state: a.state,
        zip: a.zip,
        country: a.country,
        country_code: a.countryCode,
        type: a.type,
      }),
    ),
    birthday: card.birthday,
  });
}

// Graph API body fragment (everything except the messaging envelope) for a rich message.
export function buildMetaRichBody(content: RichContent): Json {
  switch (content.kind) {
    case 'buttons':
      return interactive({
        type: 'button',
        header: header(content.header),
        body: { text: content.body },
        footer: text(content.footer),
        action: {
          buttons: content.buttons.map((b) => ({
            type: 'reply',
            reply: { id: b.id, title: b.title },
          })),
        },
      });
    case 'list':
      return interactive({
        type: 'list',
        header: textHeader(content.header),
        body: { text: content.body },
        footer: text(content.footer),
        action: {
          button: content.buttonText,
          sections: content.sections.map((s) =>
            compact({
              title: s.title,
              rows: s.rows.map((r) =>
                compact({ id: r.id, title: r.title, description: r.description }),
              ),
            }),
          ),
        },
      });
    case 'cta_url':
      return interactive({
        type: 'cta_url',
        header: header(content.header),
        body: { text: content.body },
        footer: text(content.footer),
        action: {
          name: 'cta_url',
          parameters: { display_text: content.displayText, url: content.url },
        },
      });
    case 'product':
      return interactive({
        type: 'product',
        body: text(content.body),
        footer: text(content.footer),
        action: { catalog_id: content.catalogId, product_retailer_id: content.productRetailerId },
      });
    case 'product_list':
      return interactive({
        type: 'product_list',
        header: textHeader(content.header),
        body: { text: content.body },
        footer: text(content.footer),
        action: {
          catalog_id: content.catalogId,
          sections: content.sections.map((s) => ({
            title: s.title,
            product_items: s.productRetailerIds.map((id) => ({ product_retailer_id: id })),
          })),
        },
      });
    case 'catalog':
      return interactive({
        type: 'catalog_message',
        body: { text: content.body },
        footer: text(content.footer),
        action: compact({
          name: 'catalog_message',
          parameters: content.thumbnailProductRetailerId
            ? { thumbnail_product_retailer_id: content.thumbnailProductRetailerId }
            : undefined,
        }),
      });
    case 'location_request':
      return interactive({
        type: 'location_request_message',
        body: { text: content.body },
        action: { name: 'send_location' },
      });
    case 'flow':
      return interactive({
        type: 'flow',
        header: textHeader(content.header),
        body: { text: content.body },
        footer: text(content.footer),
        action: { name: 'flow', parameters: flowParameters(content) },
      });
    case 'reaction':
      return {
        type: 'reaction',
        reaction: { message_id: content.messageId, emoji: content.emoji },
      };
    case 'contacts':
      return { type: 'contacts', contacts: content.contacts.map(contactCard) };
  }
}

function flowParameters(content: Extract<RichContent, { kind: 'flow' }>): Json {
  return compact({
    flow_message_version: '3',
    flow_token: content.flowToken,
    flow_id: content.flowId,
    flow_cta: content.flowCta,
    flow_action: content.flowAction,
    mode: content.mode === 'draft' ? 'draft' : undefined,
    flow_action_payload:
      content.flowAction === 'navigate'
        ? compact({ screen: content.screen, data: content.data })
        : undefined,
  });
}
