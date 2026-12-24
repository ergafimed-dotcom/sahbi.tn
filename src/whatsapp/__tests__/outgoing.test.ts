import { describe, expect, it, vi } from "vitest";

import { createOutgoingTextSender, type OutgoingBatchSendInput, type OutgoingTextDeps } from "@/whatsapp/outgoing";
import { chunkPauseMs } from "@/whatsapp/rhythm";

const LONG = "x".repeat(1_100);

function setup(overrides: Partial<OutgoingTextDeps> = {}) {
  const batches: OutgoingBatchSendInput[] = [];
  const warnings: Array<{ event: string; fields?: Record<string, unknown> }> = [];
  const infos: Array<{ event: string; fields?: Record<string, unknown> }> = [];
  const sentIds = ["wamid.out.1"];

  const send = createOutgoingTextSender({
    send: async (input) => {
      batches.push(input);
      return sentIds;
    },
    logger: {
      info: (event, fields) => {
        infos.push({ event, ...(fields ? { fields } : {}) });
      },
      warn: (event, fields) => {
        warnings.push({ event, ...(fields ? { fields } : {}) });
      },
    },
    sanitize: async (text) => ({ text, broken: [], replaced: [] }),
    ...overrides,
  });

  return { send, batches, warnings, infos, sentIds };
}

describe("createOutgoingTextSender", () => {
  it("sends a short text once, with the paced gradient and no page", async () => {
    const { send, batches } = setup();

    const result = await send({ to: "+21628287799", text: "أهلا" });

    expect(batches).toHaveLength(1);
    expect(batches[0]?.text).toBe("أهلا");
    expect(batches[0]?.pauseMs).toBe(chunkPauseMs);
    expect(batches[0]?.messageId).toBeUndefined();
    expect(result.ids).toEqual(["wamid.out.1"]);
  });

  it("forwards the inbound message id for inter-batch typing", async () => {
    const { send, batches } = setup();

    await send({ to: "+2162", text: "أهلا", messageId: "wamid.in.1" });

    expect(batches[0]?.messageId).toBe("wamid.in.1");
  });

  it("publishes a long answer and exempts the fresh link from the check", async () => {
    const publishPage = vi.fn(async () => "https://my.sahbi.tn/cloud/s/aaaaaaaaaaaaaaaa");
    const sanitize = vi.fn(async (text: string) => ({ text, broken: [], replaced: [] }));
    const { send, batches } = setup({ publishPage, sanitize });

    await send({ to: "+2162", text: LONG });

    expect(publishPage).toHaveBeenCalledWith("+2162", LONG);
    expect(batches[0]?.text).toContain("✅ هاك الصفحة كاملة:");
    expect(batches[0]?.text).toContain("https://my.sahbi.tn/cloud/s/aaaaaaaaaaaaaaaa");
    expect(sanitize).toHaveBeenCalledWith(expect.any(String), {
      exempt: ["https://my.sahbi.tn/cloud/s/aaaaaaaaaaaaaaaa"],
    });
  });

  it("keeps the FULL answer when publishing fails (never an apology instead)", async () => {
    const publishPage = vi.fn(async () => {
      throw new Error("worker 503");
    });
    const { send, batches, warnings } = setup({ publishPage });

    const result = await send({ to: "+2162", text: LONG });

    expect(result.text).toBe(LONG);
    expect(batches[0]?.text).toBe(LONG);
    expect(warnings).toContainEqual({
      event: "whatsapp.long_text_publish_failed",
      fields: {
        tool: "publishTextPage",
        durationMs: expect.any(Number),
        length: LONG.length,
        error: "worker 503",
      },
    });
  });

  it("reports a replaced invented link and appends one honest line", async () => {
    const sanitize = vi.fn(async () => ({
      text: "شوف (الرابط القديم ما بقاش متاح)",
      broken: [],
      replaced: ["https://sahbi-pages.pages.dev/abc"],
    }));
    const { send, batches, warnings } = setup({ sanitize });

    await send({ to: "+2162", text: "شوف https://sahbi-pages.pages.dev/abc" });

    expect(batches[0]?.text).toContain("الرابط القديم ما بقاش يخدم");
    expect(warnings).toContainEqual({
      event: "whatsapp.invalid_page_link",
      fields: { broken: 0, replaced: 1 },
    });
  });

  it("reports a dead official link too", async () => {
    const sanitize = vi.fn(async () => ({
      text: "dead (الرابط القديم ما بقاش متاح)",
      broken: ["https://my.sahbi.tn/cloud/s/bbbbbbbbbbbbbbbb"],
      replaced: [],
    }));
    const { send, batches } = setup({ sanitize });

    await send({ to: "+2162", text: "dead https://my.sahbi.tn/cloud/s/bbbbbbbbbbbbbbbb" });

    expect(batches[0]?.text).toContain("الرابط القديم ما بقاش يخدم");
  });

  it("still sends the text when the link check itself throws", async () => {
    const sanitize = vi.fn(async () => {
      throw new Error("dns down");
    });
    const { send, batches } = setup({ sanitize });

    await send({ to: "+2162", text: "شوف https://my.sahbi.tn/cloud/s/aaaaaaaaaaaaaaaa" });

    expect(batches[0]?.text).toBe("شوف https://my.sahbi.tn/cloud/s/aaaaaaaaaaaaaaaa");
  });

  it("hands the accepted ids and final text to onSent", async () => {
    const onSent = vi.fn();
    const { send } = setup({ onSent });

    await send({ to: "+2162", text: "أهلا" });

    expect(onSent).toHaveBeenCalledWith({ ids: ["wamid.out.1"], text: "أهلا" });
  });

  it("strips a leaked tool-call trace before sending anything", async () => {
    const { send, batches, warnings } = setup();

    const result = await send({
      to: "+2162",
      text: "declaration:default_api:sahbi_app_list_tools(toolkit:canva)",
    });

    expect(result.text).not.toContain("declaration");
    expect(result.text).not.toContain("sahbi_app_list_tools");
    expect(batches[0]?.text).toBe(result.text);
    expect(batches[0]?.text.length).toBeGreaterThan(0);
    expect(warnings.some((w) => w.event === "whatsapp.tool_trace_stripped")).toBe(true);
  });

  it("keeps the real answer and removes only the leaked trace", async () => {
    const { send, batches } = setup();

    await send({
      to: "+2162",
      text: "باهي، توة نتحقق:\ndeclaration:default_api:sahbi_app_list_tools(toolkit:canva)\nنكمّل معاك.",
    });

    expect(batches[0]?.text).toBe("باهي، توة نتحقق:\n\nنكمّل معاك.");
    expect(batches[0]?.text).not.toContain("default_api");
  });

  it("does not publish a short text even when a publisher is wired", async () => {
    const publishPage = vi.fn(async () => "https://my.sahbi.tn/cloud/s/aaaaaaaaaaaaaaaa");
    const { send } = setup({ publishPage });

    await send({ to: "+2162", text: "أهلا" });

    expect(publishPage).not.toHaveBeenCalled();
  });
});
