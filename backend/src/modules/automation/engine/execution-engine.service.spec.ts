import { ExecutionStatus, StepStatus } from '@prisma/client';
import { UnrecoverableError } from 'bullmq';
import { WorkflowDefinition } from '../definition/workflow-definition.types';
import { ExecutionEngineService } from './execution-engine.service';
import {
  HandlerResult,
  NodeHandler,
  RetryableStepError,
  TerminalStepError,
} from './node-handler.interface';
import { StepFailureService } from './step-failure.service';

const definition: WorkflowDefinition = {
  entryNodeId: 't',
  nodes: [
    { id: 't', type: 'trigger', config: {} },
    { id: 'w', type: 'wait', config: {} },
    { id: 'h', type: 'http_request', config: { onError: 'continue' } },
    { id: 'e', type: 'end', config: {} },
  ],
  edges: [
    { id: '1', from: 't', to: 'w' },
    { id: '2', from: 'w', to: 'h' },
    { id: '3', from: 'h', to: 'e' },
    { id: '4', from: 'h', to: 'e', when: 'error' },
  ],
};

function setup(
  results: Partial<Record<string, () => Promise<HandlerResult>>>,
  overrides: Record<string, unknown> = {},
) {
  const execution = {
    id: 'x1',
    organizationId: 'o1',
    workflowId: 'wf',
    versionId: 'v1',
    contactId: null,
    conversationId: null,
    status: ExecutionStatus.RUNNING,
    stepCount: 0,
    currentNodeId: 't',
    startedAt: new Date(),
    context: {},
    triggerEvent: { name: 'api', payload: {} },
    version: { id: 'v1', definition },
    workflow: {
      id: 'wf',
      settings: {},
      status: 'ACTIVE',
      organization: { id: 'o1', timezone: 'UTC' },
    },
    ...overrides,
  };
  const repo = {
    load: jest.fn().mockResolvedValue(execution),
    currentAttempt: jest.fn().mockResolvedValue(1),
    upsertStep: jest.fn().mockResolvedValue(undefined),
    advance: jest.fn().mockResolvedValue(undefined),
    finish: jest.fn().mockResolvedValue(undefined),
    failOutright: jest.fn().mockResolvedValue(undefined),
  };
  const queue = { enqueueStep: jest.fn(), enqueueWaitTimeout: jest.fn() };
  const handlers = {
    get: (type: string): NodeHandler => ({
      type: type as never,
      execute: results[type] ?? (async () => ({ output: {} })),
    }),
  };
  const contextBuilder = {
    build: jest.fn().mockResolvedValue({ contact: null, evaluation: { now: '' } }),
  };
  const failures = new StepFailureService(repo as never, queue as never);
  const engine = new ExecutionEngineService(
    repo as never,
    contextBuilder as never,
    handlers as never,
    queue as never,
    failures,
  );
  return { engine, repo, queue, execution };
}

describe('ExecutionEngineService', () => {
  it('skips jobs whose sequence does not match', async () => {
    const { engine, repo } = setup({});
    expect(await engine.runStep({ executionId: 'x1', nodeId: 't', sequence: 3 })).toBe('skipped');
    expect(repo.upsertStep).not.toHaveBeenCalled();
  });

  it('skips cancelled executions', async () => {
    const { engine } = setup({}, { status: ExecutionStatus.CANCELLED });
    expect(await engine.runStep({ executionId: 'x1', nodeId: 't', sequence: 1 })).toBe('skipped');
  });

  it('advances to the next node and enqueues it', async () => {
    const { engine, queue, repo } = setup({});
    expect(await engine.runStep({ executionId: 'x1', nodeId: 't', sequence: 1 })).toBe('advanced');
    expect(queue.enqueueStep).toHaveBeenCalledWith({ executionId: 'x1', nodeId: 'w', sequence: 2 });
    expect(repo.upsertStep).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: StepStatus.COMPLETED }),
    );
  });

  it('parks waits with a delayed job', async () => {
    const resumeAt = new Date(Date.now() + 5000);
    const { engine, queue, repo } = setup(
      { wait: async () => ({ wait: { kind: 'until', resumeAt } }) },
      { stepCount: 1, currentNodeId: 'w' },
    );
    expect(await engine.runStep({ executionId: 'x1', nodeId: 'w', sequence: 2 })).toBe('waiting');
    expect(repo.advance).toHaveBeenCalledWith(
      'x1',
      expect.objectContaining({ status: ExecutionStatus.WAITING, resumeAt }),
    );
    expect(queue.enqueueStep.mock.calls[0][1].delayMs).toBeGreaterThan(0);
  });

  it('completes on end nodes', async () => {
    const { engine, repo } = setup({ end: async () => ({ terminate: true }) }, { stepCount: 3 });
    expect(await engine.runStep({ executionId: 'x1', nodeId: 'e', sequence: 4 })).toBe('completed');
    expect(repo.finish).toHaveBeenCalledWith(
      expect.anything(),
      ExecutionStatus.COMPLETED,
      expect.anything(),
    );
  });

  it('rethrows retryable errors while attempts remain', async () => {
    const { engine, repo } = setup({
      trigger: async () => Promise.reject(new RetryableStepError('flaky')),
    });
    await expect(engine.runStep({ executionId: 'x1', nodeId: 't', sequence: 1 })).rejects.toThrow(
      'flaky',
    );
    expect(repo.finish).not.toHaveBeenCalled();
  });

  it('fails terminally and stops the execution', async () => {
    const { engine, repo } = setup({
      trigger: async () => Promise.reject(new TerminalStepError('bad')),
    });
    await expect(
      engine.runStep({ executionId: 'x1', nodeId: 't', sequence: 1 }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(repo.finish).toHaveBeenCalledWith(
      expect.anything(),
      ExecutionStatus.FAILED,
      expect.anything(),
    );
  });

  it('follows the error edge when onError is continue', async () => {
    const { engine, queue } = setup(
      { http_request: async () => Promise.reject(new TerminalStepError('400')) },
      { stepCount: 2 },
    );
    expect(await engine.runStep({ executionId: 'x1', nodeId: 'h', sequence: 3 })).toBe('continued');
    expect(queue.enqueueStep).toHaveBeenCalledWith({ executionId: 'x1', nodeId: 'e', sequence: 4 });
  });

  it('enforces the step cap', async () => {
    const { engine, repo } = setup(
      {},
      {
        stepCount: 4,
        workflow: {
          id: 'wf',
          settings: { maxSteps: 4 },
          organization: { id: 'o1', timezone: 'UTC' },
        },
      },
    );
    await expect(
      engine.runStep({ executionId: 'x1', nodeId: 'e', sequence: 5 }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(repo.failOutright).toHaveBeenCalledWith(expect.anything(), 'STEP_LIMIT_EXCEEDED');
  });
});
