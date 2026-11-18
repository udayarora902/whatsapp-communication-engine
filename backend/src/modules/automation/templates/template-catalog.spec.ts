import { validateWorkflowDefinition } from '../definition/workflow-definition.validator';
import { entryTriggerType } from '../workflows.service';
import { findWorkflowTemplate, WORKFLOW_TEMPLATES } from './template-catalog';
import { resolveTemplateInputs } from './template-inputs';

const CHANNEL = '11111111-1111-4111-8111-111111111111';
const SEGMENT = '22222222-2222-4222-8222-222222222222';

// Fills every required input with a plausible value; optional inputs keep their defaults.
function sampleInputs(key: string): Record<string, unknown> {
  const template = findWorkflowTemplate(key)!;
  const out: Record<string, unknown> = {};
  for (const spec of template.inputs) {
    if (!spec.required) continue;
    out[spec.key] =
      spec.type === 'uuid' ? (spec.key === 'segmentId' ? SEGMENT : CHANNEL) : `${spec.key}_v1`;
  }
  return out;
}

describe('workflow template catalog', () => {
  it('has unique keys and covers the commerce flows', () => {
    const keys = WORKFLOW_TEMPLATES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(
      expect.arrayContaining([
        'cod_order_confirmation',
        'cod_to_prepaid',
        'order_confirmation',
        'shipping_update',
        'out_for_delivery',
        'delivered_review_request',
        'abandoned_cart_recovery',
        'welcome_series',
        'winback',
      ]),
    );
  });

  it.each(WORKFLOW_TEMPLATES.map((t) => [t.key]))('%s builds a valid definition', (key) => {
    const template = findWorkflowTemplate(key)!;
    const blueprint = template.build(resolveTemplateInputs(template.inputs, sampleInputs(key)));
    const result = validateWorkflowDefinition(blueprint.definition);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(entryTriggerType(blueprint.definition)).toBe(template.triggerType);
    expect(blueprint.triggerType).toBe(template.triggerType);
    for (const message of template.messageTemplates) {
      expect(template.inputs.map((i) => i.key)).toContain(message.input);
    }
  });

  it('applies inputs to the COD confirmation flow', () => {
    const template = findWorkflowTemplate('cod_order_confirmation')!;
    const blueprint = template.build(
      resolveTemplateInputs(template.inputs, {
        ...sampleInputs('cod_order_confirmation'),
        replyTimeoutHours: '12',
        templateLanguage: 'hi',
      }),
    );
    const nodes = Object.fromEntries(blueprint.definition.nodes.map((n) => [n.id, n]));
    expect(nodes.await.config).toMatchObject({ timeoutSeconds: 12 * 3600 });
    expect(nodes.ask.config).toMatchObject({
      channelId: CHANNEL,
      template: {
        name: 'templateName_v1',
        language: 'hi',
        quickReplyPayloads: ['cod_confirm', 'cod_cancel'],
      },
    });
    expect(blueprint.triggerConfig.filters?.rules[0]).toMatchObject({
      left: 'event.payload.isCod',
      right: true,
    });
  });

  it('puts the discount into the COD to prepaid payment link', () => {
    const template = findWorkflowTemplate('cod_to_prepaid')!;
    const blueprint = template.build(
      resolveTemplateInputs(template.inputs, {
        ...sampleInputs('cod_to_prepaid'),
        discountPercent: 5,
      }),
    );
    const link = blueprint.definition.nodes.find((n) => n.type === 'razorpay_payment_link');
    expect(link?.config).toMatchObject({ discountPercent: 5, saveAs: 'paymentLink' });
  });

  it('rejects missing, unknown and out of range inputs', () => {
    const template = findWorkflowTemplate('abandoned_cart_recovery')!;
    let details: unknown;
    try {
      resolveTemplateInputs(template.inputs, { channelId: 'nope', discountPercent: 90, extra: 1 });
    } catch (error) {
      details = (error as { getResponse(): unknown }).getResponse();
    }
    expect(JSON.stringify(details)).toContain('extra is not an input of this template');
    expect(JSON.stringify(details)).toContain('channelId must be a UUID');
    expect(JSON.stringify(details)).toContain('templateName is required');
    expect(JSON.stringify(details)).toContain('discountPercent must be a number between 1 and 50');
  });

  it('validates cron inputs for the win back schedule', () => {
    const template = findWorkflowTemplate('winback')!;
    expect(() =>
      resolveTemplateInputs(template.inputs, { ...sampleInputs('winback'), cron: 'every day' }),
    ).toThrow('Template inputs are invalid');
  });
});
