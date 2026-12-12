/**
 * Trace-aware observability helpers.
 *
 * Every line emitted here carries `trace_id` and `span`, so one inbound
 * message can be followed across gateway -> queue -> agent -> memory -> tools
 * -> scheduler -> outbound. Dependency-free: only shared contracts + logger.
 */

import type { TraceContext, TraceSpan } from "@/lib/contracts/trace";
import { logger, serializeError, type LogFields, type LogLevel } from "@/lib/logger";

/**
 * Internal emitter. `span` is a plain string so callers holding a
 * TraceContext (whose span is a free-form string) need no unsafe cast.
 * Trace fields are written last: callers can never override them.
 */
function emit(
  level: LogLevel,
  span: string,
  traceId: string,
  event: string,
  fields: LogFields = {},
): void {
  logger[level](event, { ...fields, trace_id: traceId, span });
}

/** Writes one structured log line that always carries trace_id and span. */
export function logSpan(
  level: LogLevel,
  span: TraceSpan,
  traceId: string,
  event: string,
  fields: LogFields = {},
): void {
  emit(level, span, traceId, event, fields);
}

/**
 * Runs `operation` as a traced span: start at debug, end at info with
 * `duration_ms`, failure at error with `duration_ms` + a serialized error.
 * The original result is returned and the original error is rethrown.
 */
export async function withTrace<T>(
  ctx: TraceContext,
  operation: () => Promise<T>,
): Promise<T> {
  const startedAt = Date.now();
  emit("debug", ctx.span, ctx.trace_id, "trace.span_start");

  try {
    const result = await operation();
    emit("info", ctx.span, ctx.trace_id, "trace.span_end", {
      duration_ms: Date.now() - startedAt,
    });
    return result;
  } catch (error) {
    emit("error", ctx.span, ctx.trace_id, "trace.span_error", {
      duration_ms: Date.now() - startedAt,
      error: serializeError(error),
    });
    throw error;
  }
}
