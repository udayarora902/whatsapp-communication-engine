import { HttpError } from '../../../infra/http/http-client.service';
import { WorkflowDefinition } from '../definition/workflow-definition.types';
import { resolveNextNodeId } from './edge-resolver';
import { classifyError } from './error-classification';
import { RetryableStepError, TerminalStepError } from './node-handler.interface';
import { nextTimeOfDay } from './wait-time';

const def: WorkflowDefinition = {
  entryNodeId: 't',
  nodes: [],
  edges: [
    { id: '1', from: 'c', to: 'yes', when: 'true' },
    { id: '2', from: 'c', to: 'no', when: 'false' },
    { id: '3', from: 'b', to: 'gold', when: 'gold' },
    { id: '4', from: 'b', to: 'other', when: 'default' },
    { id: '5', from: 'h', to: 'oops', when: 'error' },
    { id: '6', from: 'h', to: 'next' },
  ],
};

describe('edge resolver', () => {
  it('follows labeled condition edges', () => {
    expect(resolveNextNodeId(def, 'c', 'true')).toBe('yes');
    expect(resolveNextNodeId(def, 'c', 'false')).toBe('no');
  });
  it('falls back to the default branch', () => {
    expect(resolveNextNodeId(def, 'b', 'gold')).toBe('gold');
    expect(resolveNextNodeId(def, 'b', 'silver')).toBe('other');
  });
  it('skips error edges for normal flow and uses them on error', () => {
    expect(resolveNextNodeId(def, 'h')).toBe('next');
    expect(resolveNextNodeId(def, 'h', 'error')).toBe('oops');
    expect(resolveNextNodeId(def, 'c', 'error')).toBeUndefined();
  });
  it('returns undefined when there is no outgoing edge', () => {
    expect(resolveNextNodeId(def, 'end')).toBeUndefined();
  });
});

describe('error classification', () => {
  it('classifies retryable and terminal errors', () => {
    expect(classifyError(new RetryableStepError('x')).retryable).toBe(true);
    expect(classifyError(new TerminalStepError('x')).retryable).toBe(false);
    expect(classifyError(new HttpError('x', 503, '')).retryable).toBe(true);
    expect(classifyError(new HttpError('x', 404, '')).retryable).toBe(false);
    const net = Object.assign(new Error('reset'), { code: 'ECONNRESET' });
    expect(classifyError(net).retryable).toBe(true);
    expect(classifyError(new Error('boom')).retryable).toBe(false);
  });
});

describe('wait time', () => {
  it('computes the next wall clock time in a timezone', () => {
    const now = new Date('2026-03-02T10:00:00Z');
    expect(nextTimeOfDay(now, '18:00', 'Asia/Kolkata').toISOString()).toBe(
      '2026-03-02T12:30:00.000Z',
    );
    expect(nextTimeOfDay(now, '09:00', 'UTC').toISOString()).toBe('2026-03-03T09:00:00.000Z');
  });
});
