import { describe, expect, it } from "vitest";

import { tokenMatches } from "../intents";
import { signWebhookPayload, verifyWebhookSignature } from "../signature";

describe("payment webhook signature", () => {
  const secret = "test-secret";
  const body = JSON.stringify({ intentId: "abc", status: "paid" });

  it("accepts a signature it produced", () => {
    const signature = signWebhookPayload(body, secret);
    expect(verifyWebhookSignature(body, signature, secret)).toBe(true);
    expect(verifyWebhookSignature(body, `sha256=${signature}`, secret)).toBe(true);
  });

  it("rejects a tampered body, a wrong secret or a missing signature", () => {
    const signature = signWebhookPayload(body, secret);
    expect(verifyWebhookSignature(`${body} `, signature, secret)).toBe(false);
    expect(verifyWebhookSignature(body, signature, "other-secret")).toBe(false);
    expect(verifyWebhookSignature(body, "", secret)).toBe(false);
    expect(verifyWebhookSignature(body, "not-hex", secret)).toBe(false);
    expect(verifyWebhookSignature(body, signature, "")).toBe(false);
  });
});

describe("payment link token", () => {
  it("matches only the exact token", () => {
    expect(tokenMatches("token-123", "token-123")).toBe(true);
    expect(tokenMatches("token-123", "token-124")).toBe(false);
    expect(tokenMatches("", "token-123")).toBe(false);
    expect(tokenMatches("token-123", "")).toBe(false);
  });
});
