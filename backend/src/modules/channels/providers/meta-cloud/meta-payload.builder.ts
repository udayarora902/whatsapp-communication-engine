import {
  OutboundPayload,
  OutboundTemplateComponent,
  OutboundTemplateParameter,
  TemplateActionParameter,
} from '../provider.interface';
import { buildMetaRichBody, compact } from './meta-rich.builder';

type Json = Record<string, unknown>;

// Converts a provider neutral outbound payload into the Graph API /messages request body.
export function buildMetaMessageBody(payload: OutboundPayload): Json {
  const base: Json = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: payload.to,
  };
  switch (payload.type) {
    case 'text':
      return {
        ...base,
        type: 'text',
        text: { body: payload.text, preview_url: payload.previewUrl ?? false },
      };
    case 'template':
      return {
        ...base,
        type: 'template',
        template: {
          name: payload.name,
          language: { code: payload.language },
          components: (payload.components ?? []).map(buildTemplateComponent),
        },
      };
    case 'media': {
      const media: Json = { link: payload.url };
      if (payload.caption && payload.mediaType !== 'audio' && payload.mediaType !== 'sticker') {
        media.caption = payload.caption;
      }
      if (payload.filename && payload.mediaType === 'document') {
        media.filename = payload.filename;
      }
      return { ...base, type: payload.mediaType, [payload.mediaType]: media };
    }
    case 'interactive':
      return { ...base, type: 'interactive', interactive: payload.interactive };
    case 'location':
      return {
        ...base,
        type: 'location',
        location: {
          latitude: payload.latitude,
          longitude: payload.longitude,
          name: payload.name,
          address: payload.address,
        },
      };
    case 'rich':
      return { ...base, ...buildMetaRichBody(payload.content) };
    default:
      throw new Error('Unsupported outbound payload type');
  }
}

function buildAction(action: TemplateActionParameter | undefined): Json {
  return compact({
    flow_token: action?.flowToken,
    flow_action_data: action?.flowActionData,
    thumbnail_product_retailer_id: action?.thumbnailProductRetailerId,
    sections: action?.sections?.map((s) => ({
      title: s.title,
      product_items: s.productRetailerIds.map((id) => ({ product_retailer_id: id })),
    })),
  });
}

function buildTemplateParameter(param: OutboundTemplateParameter): Json {
  switch (param.type) {
    case 'text':
      return { type: 'text', text: param.value };
    case 'image':
    case 'video':
    case 'document':
      return { type: param.type, [param.type]: { link: param.value } };
    case 'payload':
      return { type: 'payload', payload: param.value };
    case 'coupon_code':
      return { type: 'coupon_code', coupon_code: param.value };
    case 'action':
      return { type: 'action', action: buildAction(param.action) };
    case 'limited_time_offer':
      // The value is the offer expiry as epoch milliseconds.
      return {
        type: 'limited_time_offer',
        limited_time_offer: { expiration_time_ms: Number(param.value) },
      };
    case 'product':
      return {
        type: 'product',
        product: compact({
          product_retailer_id: param.product?.productRetailerId ?? param.value,
          catalog_id: param.product?.catalogId,
        }),
      };
    case 'currency': {
      // Expected value format: "CODE:amount_in_minor_units:fallback", for example "INR:49900:Rs 499".
      const [code, amount, fallback] = param.value.split(':');
      return {
        type: 'currency',
        currency: {
          code,
          amount_1000: Number(amount) * 10,
          fallback_value: fallback ?? param.value,
        },
      };
    }
    case 'date_time':
      return { type: 'date_time', date_time: { fallback_value: param.value } };
    default:
      return { type: 'text', text: param.value };
  }
}

function buildTemplateComponent(component: OutboundTemplateComponent): Json {
  if (component.type === 'carousel') {
    return {
      type: 'carousel',
      cards: (component.cards ?? []).map((card) => ({
        card_index: card.cardIndex,
        components: card.components.map(buildTemplateComponent),
      })),
    };
  }
  const out: Json = {
    type: component.type,
    parameters: component.parameters.map(buildTemplateParameter),
  };
  if (component.type === 'button') {
    out.sub_type = component.subType ?? 'quick_reply';
    out.index = String(component.index ?? 0);
  }
  return out;
}
