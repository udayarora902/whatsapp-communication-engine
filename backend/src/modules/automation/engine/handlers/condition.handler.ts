import { Injectable } from '@nestjs/common';
import { ConditionConfig } from '../../definition/workflow-definition.types';
import { ConditionGroup, EvaluationHooks } from '../../expressions/condition.types';
import { evaluateCondition } from '../../expressions/condition-evaluator';
import { SegmentsService } from '../../../segments/segments.service';
import {
  HandlerContext,
  HandlerResult,
  NodeHandler,
  TerminalStepError,
} from '../node-handler.interface';

@Injectable()
export class ConditionHandler implements NodeHandler {
  readonly type = 'condition' as const;

  constructor(private readonly segments: SegmentsService) {}

  hooksFor(organizationId: string): EvaluationHooks {
    return {
      isSegmentMember: (segmentId, contactId) =>
        this.segments.isMember(organizationId, segmentId, contactId),
    };
  }

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const config = ctx.node.config as unknown as ConditionConfig;
    if (!config.condition) {
      throw new TerminalStepError('Condition node has no condition configured', 'INVALID_CONFIG');
    }
    const result = await evaluateCondition(
      config.condition as ConditionGroup,
      ctx.evaluation,
      this.hooksFor(ctx.execution.organizationId),
    );
    return { output: { result }, nextEdgeLabel: result ? 'true' : 'false' };
  }
}
