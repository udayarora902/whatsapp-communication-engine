import { ConditionGroup } from '../expressions/condition.types';
import { WorkflowDefinition, WorkflowSettings } from '../definition/workflow-definition.types';

export type TemplateInputType = 'string' | 'uuid' | 'integer' | 'number' | 'cron';

export interface TemplateInputSpec {
  key: string;
  type: TemplateInputType;
  required: boolean;
  description: string;
  default?: string | number;
  min?: number;
  max?: number;
}

export type TemplateInputs = Record<string, string | number | undefined>;

export type TemplateCategory = 'cod' | 'orders' | 'cart' | 'engagement';

// What a template produces for one install: everything CreateWorkflowDto needs.
export interface WorkflowBlueprint {
  name: string;
  description: string;
  triggerType: string;
  triggerConfig: { filters?: ConditionGroup; cron?: string; segmentId?: string };
  definition: WorkflowDefinition;
  settings?: WorkflowSettings;
}

export interface WorkflowTemplate {
  key: string;
  name: string;
  description: string;
  category: TemplateCategory;
  triggerType: string;
  // Message templates the merchant must have approved, with the variables each one receives.
  messageTemplates: Array<{ input: string; variables: string[]; buttons?: string[] }>;
  inputs: TemplateInputSpec[];
  build(inputs: TemplateInputs): WorkflowBlueprint;
}
