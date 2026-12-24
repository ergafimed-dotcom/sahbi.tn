import { afterEach, describe, expect, it } from "vitest";

import {
  DEFAULT_EMAIL_FROM,
  EMAIL_CODE_LENGTH,
  EMAIL_CODE_MAX_ATTEMPTS,
  EMAIL_CODE_TTL_SECONDS,
  emailCodeHash,
  emailDeliveryConfigured,
  emailDevEcho,
  emailFrom,
  generateEmailCode,
  isValidEmail,
  maskEmail,
  normalizeEmail,
} from "@/lib/email";
import { SERVER_ENV } from "@/lib/contracts/env";

const saved: Record<string, string | undefined> = {};

function setEnv(key: string, value: string | undefined): void {
  if (!(key in saved)) saved[key] = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    delete saved[key];
  }
});

describe("email helpers", () => {
  it("normalises and validates addresses", () => {
    expect(normalizeEmail("  Karim@Example.COM ")).toBe("karim@example.com");
    expect(isValidEmail("karim@example.com")).toBe(true);
    expect(isValidEmail("karim@example")).toBe(false);
    expect(isValidEmail("karim.example.com")).toBe(false);
    expect(isValidEmail("a@b.cd")).toBe(true);
  });

  it("generates a zero-padded 6-digit code", () => {
    for (let i = 0; i < 200; i += 1) {
      const code = generateEmailCode();
      expect(code).toMatch(/^\d{6}$/);
      expect(code).toHaveLength(EMAIL_CODE_LENGTH);
    }
  });

  it("hashes the code with the email and a server secret", () => {
    setEnv(SERVER_ENV.sahbiEmailSecret, "unit-test-secret");
    const a = emailCodeHash("karim@example.com", "123456");
    const b = emailCodeHash("KARIM@example.com ", " 123456 ");
    expect(a).toBe(b);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(emailCodeHash("karim@example.com", "123457")).not.toBe(a);
    expect(emailCodeHash("sami@example.com", "123456")).not.toBe(a);

    setEnv(SERVER_ENV.sahbiEmailSecret, "another-secret");
    expect(emailCodeHash("karim@example.com", "123456")).not.toBe(a);
  });

  it("masks the address it echoes back", () => {
    expect(maskEmail("karim@example.com")).toBe("k••••@example.com");
    expect(maskEmail("a@example.com")).toBe("a•@example.com");
    expect(maskEmail("invalid")).toBe("•••");
  });

  it("reads SAHBI_EMAIL_FROM and strips dashboard quotes", () => {
    setEnv(SERVER_ENV.sahbiEmailFrom, '"Sahbi <bonjour@sahbi.tn>"');
    expect(emailFrom()).toBe("Sahbi <bonjour@sahbi.tn>");
    setEnv(SERVER_ENV.sahbiEmailFrom, "");
    expect(emailFrom()).toBe(DEFAULT_EMAIL_FROM);
  });

  it("reports whether delivery is configured", () => {
    setEnv(SERVER_ENV.resendApiKey, undefined);
    expect(emailDeliveryConfigured()).toBe(false);
    setEnv(SERVER_ENV.resendApiKey, "re_test_key");
    expect(emailDeliveryConfigured()).toBe(true);
  });

  it("never echoes the code outside production-with-flag rules", () => {
    setEnv(SERVER_ENV.sahbiEmailDevEcho, "1");
    // NODE_ENV is "test" here: echoing is allowed, production is the guard.
    expect(emailDevEcho()).toBe(true);
    setEnv(SERVER_ENV.sahbiEmailDevEcho, "0");
    expect(emailDevEcho()).toBe(false);
  });

  it("keeps the documented TTL and attempt budget", () => {
    expect(EMAIL_CODE_TTL_SECONDS).toBe(900);
    expect(EMAIL_CODE_MAX_ATTEMPTS).toBe(5);
  });
});
