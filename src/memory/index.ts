/**
 * Public entry point of the memory layer.
 *
 * Memory owns structured persistence only: conversation window, people graph,
 * commitments, preferences and human-in-the-loop approvals. It never parses
 * channel payloads and never calls the LLM.
 */

export { createSupabaseMemoryService, createSupabaseApprovalService } from "./supabase";
export { createInMemoryMemoryService, createInMemoryApprovalService } from "./in-memory";
