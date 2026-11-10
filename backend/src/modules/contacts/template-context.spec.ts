import { Contact, OptInStatus, Prisma } from '@prisma/client';
import { renderTemplate } from '../../common/utils/template-render';
import { buildTemplateContext, splitFullName } from './template-context';

function contact(overrides: Partial<Contact> = {}): Contact {
  return {
    id: 'c1',
    organizationId: 'o1',
    phoneE164: '+919876543210',
    waId: '919876543210',
    email: null,
    firstName: null,
    lastName: null,
    fullName: null,
    externalId: null,
    source: null,
    locale: null,
    timezone: null,
    city: null,
    country: null,
    attributes: {},
    optInStatus: OptInStatus.UNKNOWN,
    optedInAt: null,
    optedOutAt: null,
    lastSeenAt: null,
    lastMessageAt: null,
    lifetimeValue: new Prisma.Decimal(0),
    orderCount: 0,
    lastOrderId: null,
    lastOrderAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    erasedAt: null,
    ...overrides,
  };
}

describe('buildTemplateContext', () => {
  it('derives first and last name from fullName when parts are missing', () => {
    const ctx = buildTemplateContext(contact({ fullName: 'Asha  Devi Rao' }));
    const customer = ctx.customer as Record<string, unknown>;
    expect(customer.first_name).toBe('Asha');
    expect(customer.last_name).toBe('Devi Rao');
    expect(customer.full_name).toBe('Asha  Devi Rao');
    expect(ctx.contact).toBe(ctx.customer);
  });

  it('prefers explicit name parts and builds full_name from them', () => {
    const customer = buildTemplateContext(contact({ firstName: 'Asha', lastName: 'Rao' }))
      .customer as Record<string, unknown>;
    expect(customer.first_name).toBe('Asha');
    expect(customer.full_name).toBe('Asha Rao');
  });

  it('flattens attributes without overriding reserved keys and exposes commerce fields', () => {
    const customer = buildTemplateContext(
      contact({
        attributes: { plan: 'pro', id: 'hacked', city: 'ignored' },
        city: 'Pune',
        lifetimeValue: new Prisma.Decimal('1250.50'),
        orderCount: 3,
        lastOrderId: 'ord_9',
        externalId: 'shop_1',
      }),
    ).customer as Record<string, unknown>;
    expect(customer.plan).toBe('pro');
    expect(customer.id).toBe('c1');
    expect(customer.city).toBe('Pune');
    expect(customer.lifetime_value).toBe(1250.5);
    expect(customer.order_count).toBe(3);
    expect(customer.last_order_id).toBe('ord_9');
    expect(customer.external_id).toBe('shop_1');
  });

  it('renders through the shared template engine with empty fallbacks', () => {
    const ctx = buildTemplateContext(contact({ fullName: 'Asha' }));
    expect(
      renderTemplate('Hi {{customer.first_name}} {{customer.last_name}}|{{customer.email}}', ctx),
    ).toBe('Hi Asha |');
    expect(renderTemplate('{{contact.phone}}', ctx)).toBe('+919876543210');
  });

  it('splits names defensively', () => {
    expect(splitFullName(null)).toEqual({ first: '', last: '' });
    expect(splitFullName('  Solo ')).toEqual({ first: 'Solo', last: '' });
  });
});
