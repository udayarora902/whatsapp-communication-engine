import { Injectable } from '@nestjs/common';
import { BranchConfig } from '../../definition/workflow-definition.types';
import { toText } from '../../expressions/operators';
import { resolvePath } from '../../expressions/path-resolver';
import { DEFAULT_EDGE_LABEL } from '../edge-resolver';
import { HandlerContext, HandlerResult, NodeHandler } from '../node-handler.interface';

// Multi-way switch. The expression path is resolved against the context and compared with the
// configured cases as trimmed strings; no match follows the default edge.
@Injectable()
export class BranchHandler implements NodeHandler {
  readonly type = 'branch' as const;

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const config = ctx.node.config as unknown as BranchConfig;
    const value = toText(resolvePath(ctx.evaluation, config.expression));
    const match = (config.cases ?? []).find((candidate) => candidate.trim() === value);
    return {
      output: { value, matched: match ?? null },
      nextEdgeLabel: match ?? DEFAULT_EDGE_LABEL,
    };
  }
}
