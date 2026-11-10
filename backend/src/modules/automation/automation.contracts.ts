// Interfaces other domains may depend on when integrating with automations.

export interface StartWorkflowExecutionInput {
  organizationId: string;
  workflowId: string;
  contactId?: string | null;
  payload: Record<string, unknown>;
}

export interface WorkflowExecutionFinishedPayload {
  executionId: string;
  workflowId: string;
  contactId: string | null;
  status: 'COMPLETED' | 'FAILED';
  error: string | null;
}

export interface WorkflowExecutionStartedPayload {
  executionId: string;
  workflowId: string;
  contactId: string | null;
  trigger: string;
}
