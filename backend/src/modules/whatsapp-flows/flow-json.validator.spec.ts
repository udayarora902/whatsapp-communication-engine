import {
  attributeMapping,
  firstScreenId,
  flattenFlowResponse,
  metaFlowJson,
} from './core/flow-definition';
import { flowRowIdFromToken, newFlowToken } from './core/flow-token';
import { validateFlowDefinition } from './flow-json.validator';

export const leadFlow = {
  version: '6.0',
  screens: [
    {
      id: 'WELCOME',
      title: 'Tell us about you',
      terminal: true,
      layout: {
        type: 'SingleColumnLayout',
        children: [
          {
            type: 'Form',
            name: 'lead',
            children: [
              { type: 'TextInput', name: 'full_name', label: 'Name' },
              { type: 'Footer', label: 'Submit', 'on-click-action': { name: 'complete' } },
            ],
          },
        ],
      },
    },
  ],
  whatsapp_communication_engine: { attributeMapping: { full_name: 'lead_name' } },
};

describe('validateFlowDefinition', () => {
  it('accepts a minimal valid flow', () => {
    expect(validateFlowDefinition(leadFlow)).toEqual([]);
  });

  it('reports structural problems', () => {
    expect(validateFlowDefinition('x')).toEqual(['definition must be a Flow JSON object']);
    expect(validateFlowDefinition({ version: 6, screens: [] })).toEqual([
      'version must be a string such as "6.0"',
      'screens must be an array of 1 to 100 screens',
    ]);
    expect(
      validateFlowDefinition({
        version: '6.0',
        routing_model: { START: ['MISSING'] },
        screens: [
          { id: 'START', layout: { type: 'SingleColumnLayout', children: [] } },
          { id: 'START', layout: { type: 'SingleColumnLayout', children: [{ label: 'x' }] } },
          { id: '1bad', terminal: 'yes', layout: {} },
        ],
        whatsapp_communication_engine: { attributeMapping: { name: 'Bad Key' } },
      }),
    ).toEqual([
      'screens[0].layout.children must be a non empty array',
      'screens[1].id START is used by another screen',
      'screens[1].layout.children[0] must be an object with a component type',
      'screens[2].id must start with a letter and contain letters, digits or underscores',
      'screens[2].terminal must be a boolean',
      'screens[2].layout must be an object with a type',
      'at least one screen must be terminal',
      'routing_model.START must list existing screen ids',
      'whatsapp_communication_engine.attributeMapping.name must be a contact attribute key',
    ]);
  });
});

describe('flow definition helpers', () => {
  it('reads mapping and first screen and strips the whatsapp-communication-engine key for Meta', () => {
    expect(attributeMapping(leadFlow)).toEqual({ full_name: 'lead_name' });
    expect(firstScreenId(leadFlow)).toBe('WELCOME');
    expect(JSON.parse(metaFlowJson(leadFlow))).not.toHaveProperty('whatsapp_communication_engine');
  });

  it('flattens responses without the flow token', () => {
    expect(
      flattenFlowResponse({
        flow_token: 't',
        name: 'Asha',
        age: 31,
        optin: true,
        tags: ['a', 1, { x: 1 }],
        address: { city: 'Pune', geo: { lat: 1 } },
      }),
    ).toEqual({
      name: 'Asha',
      age: 31,
      optin: true,
      tags: ['a', 1],
      'address.city': 'Pune',
      'address.geo.lat': 1,
    });
  });

  it('round trips the flow row id through tokens', () => {
    const id = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
    const token = newFlowToken(id);
    expect(token.split(':')).toHaveLength(3);
    expect(flowRowIdFromToken(token)).toBe(id);
    expect(flowRowIdFromToken('custom-token')).toBeNull();
    expect(flowRowIdFromToken(undefined)).toBeNull();
  });
});
