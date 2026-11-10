import { Injectable } from '@nestjs/common';
import { HandlerContext, HandlerResult, NodeHandler } from '../node-handler.interface';

@Injectable()
export class EndHandler implements NodeHandler {
  readonly type = 'end' as const;

  async execute(_ctx: HandlerContext): Promise<HandlerResult> {
    return { output: {}, terminate: true };
  }
}
