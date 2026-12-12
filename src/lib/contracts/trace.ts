/**
 * Trace propagation contract: one trace_id per inbound event, carried through
 * gateway intake, queue, agent, memory, tools, scheduler and outbound.
 */

export interface TraceFields {
  trace_id: string;
}

export interface TraceContext extends TraceFields {
  /** Logical span name, e.g. "gateway.intake" or "agent.llm". */
  span: string;
}

export const TRACE_HEADER = "x-trace-id";

export const TRACE_SPANS = {
  gatewayIntake: "gateway.intake",
  gatewayOutbound: "gateway.outbound",
  agentProcess: "agent.process",
  agentTool: "agent.tool",
  agentLlm: "agent.llm",
  memoryRead: "memory.read",
  memoryWrite: "memory.write",
  schedulerRun: "scheduler.run",
} as const;

export type TraceSpan = (typeof TRACE_SPANS)[keyof typeof TRACE_SPANS];

/** Generates a UUID trace id using the Web Crypto API (Node + browser). */
export function newTraceId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `trace_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
