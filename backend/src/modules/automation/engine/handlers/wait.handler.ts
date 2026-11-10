import { Injectable } from '@nestjs/common';
import { WaitConfig } from '../../definition/workflow-definition.types';
import {
  HandlerContext,
  HandlerResult,
  NodeHandler,
  TerminalStepError,
} from '../node-handler.interface';
import { nextTimeOfDay } from '../wait-time';

// Wait nodes never block the worker. They return a wait instruction and the engine persists the
// resume time and schedules the next step as a delayed job or an event resume.
@Injectable()
export class WaitHandler implements NodeHandler {
  readonly type = 'wait' as const;

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const config = ctx.node.config as unknown as WaitConfig;
    const now = new Date();
    if (config.durationSeconds !== undefined) {
      const resumeAt = new Date(now.getTime() + config.durationSeconds * 1000);
      return { output: { resumeAt: resumeAt.toISOString() }, wait: { kind: 'until', resumeAt } };
    }
    if (config.untilTime !== undefined) {
      const timezone = config.timezone ?? ctx.organization.timezone;
      const resumeAt = nextTimeOfDay(now, config.untilTime, timezone);
      return {
        output: { resumeAt: resumeAt.toISOString(), timezone },
        wait: { kind: 'until', resumeAt },
      };
    }
    if (config.untilEvent !== undefined) {
      const timeoutAt = new Date(now.getTime() + config.untilEvent.timeoutSeconds * 1000);
      return {
        output: { untilEvent: config.untilEvent.event, timeoutAt: timeoutAt.toISOString() },
        wait: { kind: 'event', untilEvent: config.untilEvent.event, timeoutAt },
      };
    }
    throw new TerminalStepError(
      'Wait node has no duration, time or event configured',
      'INVALID_CONFIG',
    );
  }
}
