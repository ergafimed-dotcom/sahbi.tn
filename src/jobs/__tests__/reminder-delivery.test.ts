import { describe, expect, it } from "vitest";

import {
  createReminderSender,
  isWhatsAppSessionWindowError,
  isWithinSessionWindow,
} from "@/jobs/reminder-delivery";

function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const baseConfig = {
  accessToken: "test-token",
  phoneNumberId: "123",
  apiVersion: "v25.0",
  sleep: async () => {},
};

describe("reminder delivery", () => {
  it("detects the WhatsApp 24h session window error", () => {
    expect(
      isWhatsAppSessionWindowError(
        new Error(
          'Meta send failed (400): {"error":{"message":"Re-engagement message","code":131047}}',
        ),
      ),
    ).toBe(true);
    expect(isWhatsAppSessionWindowError(new Error("network down"))).toBe(false);
  });

  it("falls back to the approved template when free text is outside the window", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({ url: String(url), body });
      if (calls.length === 1) {
        return response(400, {
          error: { message: "Re-engagement message", code: 131047 },
        });
      }
      return response(200, { messages: [{ id: "wamid.1" }] });
    };

    const sender = createReminderSender({
      ...baseConfig,
      templateName: "sahbi_reminder",
      templateLanguage: "ar",
      fetchImpl,
    });
    const ids = await sender({ to: "+21628287799", text: "⏰ تذكير: قراءة كتاب" });
    expect(ids).toEqual(["wamid.1"]);

    expect(calls).toHaveLength(2);
    expect(calls[0]?.body.type).toBe("text");
    expect(calls[1]?.body).toMatchObject({
      type: "template",
      to: "+21628287799",
      template: {
        name: "sahbi_reminder",
        language: { code: "ar" },
        components: [
          {
            type: "body",
            parameters: [{ type: "text", text: "⏰ تذكير: قراءة كتاب" }],
          },
        ],
      },
    });
  });

  it("returns the Meta message id for a free-text reminder", async () => {
    const fetchImpl: typeof fetch = async () =>
      response(200, { messages: [{ id: "wamid.text" }] });
    const sender = createReminderSender({ ...baseConfig, fetchImpl });
    await expect(
      sender({ to: "+21628287799", text: "⏰ تذكير: قراءة كتاب" }),
    ).resolves.toEqual(["wamid.text"]);
  });

  it("keeps failing when no template is configured", async () => {
    const fetchImpl: typeof fetch = async () =>
      response(400, { error: { message: "Re-engagement message", code: 131047 } });
    const sender = createReminderSender({ ...baseConfig, fetchImpl });
    await expect(sender({ to: "+21628287799", text: "x" })).rejects.toThrow(/131047/);
  });

  it("goes straight to the Utility template outside the window (no wasted text attempt)", async () => {
    const calls: Array<{ body: Record<string, unknown> }> = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      calls.push({ body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
      return response(200, { messages: [{ id: "wamid.tpl" }] });
    };
    const sender = createReminderSender({
      ...baseConfig,
      templateName: "sahbi_reminder",
      fetchImpl,
    });
    const ids = await sender({
      to: "+21628287799",
      text: "⏰ تذكير: قراءة كتاب",
      forceTemplate: true,
      dedupeKey: "reminder:j1",
    });
    expect(ids).toEqual(["wamid.tpl"]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body.type).toBe("template");
  });

  it("treats only messages newer than 24 hours as inside the Service window", () => {
    const now = new Date("2026-12-27T12:00:00.000Z");
    expect(isWithinSessionWindow(new Date("2026-12-27T11:00:00.000Z"), now)).toBe(true);
    expect(isWithinSessionWindow("2026-12-26T11:59:00.000Z", now)).toBe(false);
    expect(isWithinSessionWindow("2026-12-26T12:00:00.000Z", now)).toBe(false);
    expect(isWithinSessionWindow("2026-12-27T13:00:00.000Z", now)).toBe(true);
    expect(isWithinSessionWindow(null, now)).toBe(false);
    expect(isWithinSessionWindow("not-a-date", now)).toBe(false);
  });
});
