import { Injectable } from '@nestjs/common';
import { NodeType } from '../../definition/workflow-definition.types';
import { NodeHandler, TerminalStepError } from '../node-handler.interface';
import { AddTagHandler } from './add-tag.handler';
import { AssignConversationHandler } from './assign-conversation.handler';
import { BranchHandler } from './branch.handler';
import { ConditionHandler } from './condition.handler';
import { EndHandler } from './end.handler';
import { GoogleSheetsAppendHandler } from './google-sheets-append.handler';
import { HttpRequestHandler } from './http-request.handler';
import { InvokeAiAgentHandler } from './invoke-ai-agent.handler';
import { NotifyHandler } from './notify.handler';
import { RemoveTagHandler } from './remove-tag.handler';
import { SendMessageHandler } from './send-message.handler';
import { TriggerHandler } from './trigger.handler';
import { UpdateContactHandler } from './update-contact.handler';
import { RazorpayPaymentLinkHandler } from './razorpay-payment-link.handler';
import { ShopifyCreateDiscountHandler } from './shopify-discount.handler';
import {
  ShopifyAddNoteHandler,
  ShopifyCancelOrderHandler,
  ShopifyTagOrderHandler,
} from './shopify-order.handlers';
import { WaitForReplyHandler } from './wait-for-reply.handler';
import { WaitHandler } from './wait.handler';

export const NODE_HANDLERS = [
  TriggerHandler,
  ConditionHandler,
  BranchHandler,
  WaitHandler,
  SendMessageHandler,
  AddTagHandler,
  RemoveTagHandler,
  UpdateContactHandler,
  AssignConversationHandler,
  HttpRequestHandler,
  InvokeAiAgentHandler,
  NotifyHandler,
  GoogleSheetsAppendHandler,
  WaitForReplyHandler,
  ShopifyTagOrderHandler,
  ShopifyCancelOrderHandler,
  ShopifyAddNoteHandler,
  ShopifyCreateDiscountHandler,
  RazorpayPaymentLinkHandler,
  EndHandler,
];

@Injectable()
export class HandlerRegistry {
  private readonly handlers = new Map<NodeType, NodeHandler>();

  constructor(
    trigger: TriggerHandler,
    condition: ConditionHandler,
    branch: BranchHandler,
    wait: WaitHandler,
    sendMessage: SendMessageHandler,
    addTag: AddTagHandler,
    removeTag: RemoveTagHandler,
    updateContact: UpdateContactHandler,
    assign: AssignConversationHandler,
    http: HttpRequestHandler,
    ai: InvokeAiAgentHandler,
    notify: NotifyHandler,
    end: EndHandler,
    googleSheets: GoogleSheetsAppendHandler,
    waitForReply: WaitForReplyHandler,
    shopifyTag: ShopifyTagOrderHandler,
    shopifyCancel: ShopifyCancelOrderHandler,
    shopifyNote: ShopifyAddNoteHandler,
    shopifyDiscount: ShopifyCreateDiscountHandler,
    paymentLink: RazorpayPaymentLinkHandler,
  ) {
    for (const handler of [
      trigger,
      condition,
      branch,
      wait,
      sendMessage,
      addTag,
      removeTag,
      updateContact,
      assign,
      http,
      ai,
      notify,
      end,
      googleSheets,
      waitForReply,
      shopifyTag,
      shopifyCancel,
      shopifyNote,
      shopifyDiscount,
      paymentLink,
    ]) {
      this.register(handler);
    }
  }

  register(handler: NodeHandler): void {
    this.handlers.set(handler.type, handler);
  }

  get(type: NodeType): NodeHandler {
    const handler = this.handlers.get(type);
    if (!handler) {
      throw new TerminalStepError(
        `No handler registered for node type ${type}`,
        'UNSUPPORTED_NODE',
      );
    }
    return handler;
  }
}
