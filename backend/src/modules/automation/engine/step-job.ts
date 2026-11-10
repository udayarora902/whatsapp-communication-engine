export const STEP_JOB_NAME = 'step';
export const WAIT_TIMEOUT_JOB_NAME = 'wait_timeout';

export type StepJobKind = typeof STEP_JOB_NAME | typeof WAIT_TIMEOUT_JOB_NAME;

export interface StepJobPayload {
  executionId: string;
  nodeId: string;
  sequence: number;
}

// BullMQ only accepts a colon in custom ids when the id splits into exactly three parts.
export function stepJobId(executionId: string, sequence: number): string {
  return `execution:${executionId}:step-${sequence}`;
}

export function waitTimeoutJobId(executionId: string, sequence: number): string {
  return `execution:${executionId}:timeout-${sequence}`;
}

export function stepIdempotencyKey(executionId: string, sequence: number): string {
  return `execution:${executionId}:step:${sequence}`;
}
