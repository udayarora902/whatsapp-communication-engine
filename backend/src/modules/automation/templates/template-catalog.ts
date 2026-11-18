import { codOrderConfirmation, codToPrepaid } from './cod-templates';
import { abandonedCartRecovery, welcomeSeries, winback } from './engagement-templates';
import {
  deliveredReviewRequest,
  orderConfirmation,
  outForDelivery,
  shippingUpdate,
} from './order-templates';
import { WorkflowTemplate } from './template.types';

export const WORKFLOW_TEMPLATES: readonly WorkflowTemplate[] = [
  codOrderConfirmation,
  codToPrepaid,
  orderConfirmation,
  shippingUpdate,
  outForDelivery,
  deliveredReviewRequest,
  abandonedCartRecovery,
  welcomeSeries,
  winback,
];

export function findWorkflowTemplate(key: string): WorkflowTemplate | undefined {
  return WORKFLOW_TEMPLATES.find((template) => template.key === key);
}
