import type { ComponentType } from 'react';
import type { NodeType } from '../../types';
import { ShopifyCancelForm, ShopifyDiscountForm, ShopifyNoteForm, ShopifyTagForm, RazorpayForm } from './commerce-forms';
import { ConditionForm } from './condition-form';
import { AssignForm, TagForm, UpdateContactForm } from './contact-forms';
import type { FormProps } from './fields';
import { BranchForm, TriggerForm, WaitForm, WaitForReplyForm } from './flow-forms';
import { AiAgentForm, HttpForm, SheetsForm } from './integration-forms';
import { NotifyForm, SendMessageForm } from './message-forms';

export const NODE_FORMS: Record<NodeType, ComponentType<FormProps> | null> = {
  trigger: TriggerForm,
  condition: ConditionForm,
  branch: BranchForm,
  wait: WaitForm,
  wait_for_reply: WaitForReplyForm,
  end: null,
  send_message: SendMessageForm,
  notify: NotifyForm,
  add_tag: TagForm,
  remove_tag: TagForm,
  update_contact: UpdateContactForm,
  assign_conversation: AssignForm,
  http_request: HttpForm,
  invoke_ai_agent: AiAgentForm,
  google_sheets_append: SheetsForm,
  shopify_tag_order: ShopifyTagForm,
  shopify_cancel_order: ShopifyCancelForm,
  shopify_add_note: ShopifyNoteForm,
  shopify_create_discount: ShopifyDiscountForm,
  razorpay_payment_link: RazorpayForm,
};
