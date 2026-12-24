/**
 * The single Sahbi brain.
 *
 * One Gemini conversation per WhatsApp turn, with native function calling and
 * an internal tool dispatcher. It replaces the old split where a "fast"
 * Gemini call answered without memory and a shared OpenBot agent answered
 * with tools but a wiped context.
 *
 * Everything is injected (`generate`, `executeTool`) so the loop is unit
 * tested without network or database.
 */

import type {
  ContentTurnInput,
  ContentTurnResult,
  GeminiFunctionDeclaration,
  GeminiModelId,
  GeminiTurn,
} from "@/lib/contracts/gemini";
import { buildContents, generateContentTurn } from "@/lib/gemini/client";
import {
  hasLeakedToolTrace,
  stripLeakedToolTraces,
  TOOL_TRACE_FALLBACK,
} from "@/lib/text/tool-trace";

import type { BrainToolOutcome } from "./tools";

/** Hard caps: a WhatsApp answer must stay bounded in time and cost. */
export const BRAIN_MAX_MODEL_ROUNDS = 4;
export const BRAIN_MAX_TOOL_CALLS = 8;
/** Tool output is a hint, not a document: never blow up the context. */
const TOOL_RESULT_LIMIT = 4000;

export interface BrainToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface BrainTurnInput {
  model: GeminiModelId;
  systemPrompt: string;
  /** Oldest first, already alternating as Gemini expects. */
  history: GeminiTurn[];
  userMessage: string;
  timeoutMs: number;
  maxOutputTokens?: number;
  maxRounds?: number;
  maxToolCalls?: number;
  tools?: GeminiFunctionDeclaration[];
  /** Injectable model call (tests, alternate provider). */
  generate?: (input: ContentTurnInput) => Promise<ContentTurnResult>;
  /** Executes one tool with the server-side identity already bound. */
  executeTool: (call: BrainToolCall) => Promise<BrainToolOutcome>;
}

export interface BrainTurnResult {
  text: string;
  model: GeminiModelId;
  /** Every tool call actually dispatched, in order (audit/debug). */
  toolCalls: BrainToolCall[];
  /** Names of the tools that answered with an error (learning signal). */
  toolErrors: string[];
  approvals: Array<{ approvalId: string; summary: string }>;
  rounds: number;
  latencyMs: number;
  usage?: {
    promptTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

function toolResponseContent(
  calls: Array<{ name: string; outcome: BrainToolOutcome }>,
): { role: "user"; parts: Array<{ functionResponse: { name: string; response: Record<string, unknown> } }> } {
  return {
    role: "user",
    parts: calls.map(({ name, outcome }) => ({
      functionResponse: {
        name,
        response: outcome.isError
          ? { error: outcome.text.slice(0, TOOL_RESULT_LIMIT) }
          : { result: outcome.text.slice(0, TOOL_RESULT_LIMIT) },
      },
    })),
  };
}

export async function runBrainTurn(input: BrainTurnInput): Promise<BrainTurnResult> {
  const generate = input.generate ?? generateContentTurn;
  const maxRounds = Math.max(1, input.maxRounds ?? BRAIN_MAX_MODEL_ROUNDS);
  const maxToolCalls = Math.max(1, input.maxToolCalls ?? BRAIN_MAX_TOOL_CALLS);
  const startedAt = Date.now();

  const contents = buildContents(input.history, input.userMessage);
  const toolCalls: BrainToolCall[] = [];
  const toolErrors: string[] = [];
  const approvals: Array<{ approvalId: string; summary: string }> = [];
  const usage = { promptTokens: 0, outputTokens: 0, totalTokens: 0 };
  let sawUsage = false;

  const addUsage = (turn: ContentTurnResult): void => {
    if (!turn.usage) return;
    sawUsage = true;
    usage.promptTokens += turn.usage.promptTokens ?? 0;
    usage.outputTokens += turn.usage.outputTokens ?? 0;
    usage.totalTokens += turn.usage.totalTokens ?? 0;
  };

  let round = 0;
  for (; round < maxRounds; round += 1) {
    const turn = await generate({
      model: input.model,
      systemPrompt: input.systemPrompt,
      contents,
      tools: input.tools,
      timeoutMs: input.timeoutMs,
      maxOutputTokens: input.maxOutputTokens,
    });
    addUsage(turn);

    if (turn.functionCalls.length === 0) {
      // Some model glitches spell a tool call as plain text instead of using
      // the native functionCall parts. Never relay that internal syntax:
      // ask the model once more to answer properly, then fall back safely.
      if (hasLeakedToolTrace(turn.text)) {
        if (round + 1 < maxRounds) {
          contents.push({ role: "model", parts: [{ text: turn.text.trim() }] });
          contents.push({
            role: "user",
            parts: [
              {
                text:
                  "Erreur interne : tu as écrit un appel d'outil en texte (syntaxe declaration/default_api) au lieu d'appeler l'outil. N'affiche jamais cette syntaxe technique à l'utilisateur. Utilise l'appel d'outil natif si nécessaire, sinon réponds normalement en darja tunisienne à la demande réelle de l'utilisateur.",
              },
            ],
          });
          continue;
        }
        const cleaned = stripLeakedToolTraces(turn.text);
        return {
          text: cleaned.length > 0 ? cleaned : TOOL_TRACE_FALLBACK,
          model: input.model,
          toolCalls,
          toolErrors,
          approvals,
          rounds: round + 1,
          latencyMs: Date.now() - startedAt,
          usage: sawUsage ? usage : undefined,
        };
      }
      return {
        text: turn.text.trim(),
        model: input.model,
        toolCalls,
        toolErrors,
        approvals,
        rounds: round + 1,
        latencyMs: Date.now() - startedAt,
        usage: sawUsage ? usage : undefined,
      };
    }

    // Preserve the model turn exactly, including each call's
    // thoughtSignature: without it Gemini rejects the follow-up with 400.
    contents.push({
      role: "model",
      parts: turn.functionCalls.map((call) => ({
        functionCall: { name: call.name, args: call.args },
        ...(call.thoughtSignature ? { thoughtSignature: call.thoughtSignature } : {}),
      })),
    });

    const executed: Array<{ name: string; outcome: BrainToolOutcome }> = [];
    for (const call of turn.functionCalls) {
      if (toolCalls.length >= maxToolCalls) {
        executed.push({
          name: call.name,
          outcome: {
            text: "Limite d'appels d'outils atteinte pour ce message.",
            isError: true,
          },
        });
        continue;
      }
      const outcome = await input.executeTool({ name: call.name, args: call.args });
      toolCalls.push({ name: call.name, args: call.args });
      if (outcome.isError) toolErrors.push(call.name);
      if (outcome.pendingApproval) approvals.push(outcome.pendingApproval);
      executed.push({ name: call.name, outcome });
    }

    contents.push(toolResponseContent(executed));
  }

  // Budget exhausted: ask once more for a plain answer, tools disabled.
  const finalTurn = await generate({
    model: input.model,
    systemPrompt: input.systemPrompt,
    contents,
    timeoutMs: input.timeoutMs,
    maxOutputTokens: input.maxOutputTokens,
  });
  addUsage(finalTurn);

  const finalText = stripLeakedToolTraces(finalTurn.text);
  return {
    text: finalText.length > 0 ? finalText : TOOL_TRACE_FALLBACK,
    model: input.model,
    toolCalls,
    toolErrors,
    approvals,
    rounds: maxRounds + 1,
    latencyMs: Date.now() - startedAt,
    usage: sawUsage ? usage : undefined,
  };
}
