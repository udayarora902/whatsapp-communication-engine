import { isSpanContextValid, trace } from '@opentelemetry/api';

// Pino mixin: attaches the active trace and span ids so logs can be joined with traces. Returns
// an empty object when tracing is disabled, which keeps log lines unchanged.
export function traceLogFields(): Record<string, string> {
  const span = trace.getActiveSpan();
  if (!span) {
    return {};
  }
  const context = span.spanContext();
  if (!isSpanContextValid(context)) {
    return {};
  }
  return { traceId: context.traceId, spanId: context.spanId };
}
