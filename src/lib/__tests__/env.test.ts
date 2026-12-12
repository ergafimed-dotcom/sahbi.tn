import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ENV_DEFAULTS, SERVER_ENV } from "@/lib/contracts/env";
import { AppError } from "@/lib/contracts/errors";
import {
  getServerEnv,
  resetServerEnvCacheForTests,
  tryGetServerEnv,
} from "@/lib/env/server";

const REQUIRED_VALUES: Record<string, string> = {
  [SERVER_ENV.supabaseUrl]: "https://example.supabase.co",
  [SERVER_ENV.supabaseServiceRoleKey]: "test-service-role-key",
  [SERVER_ENV.geminiApiKey]: "test-gemini-key",
};

const REQUIRED_NAMES = Object.keys(REQUIRED_VALUES);

let savedEnv: Record<string, string | undefined> = {};

function setRequiredEnv(): void {
  for (const [key, value] of Object.entries(REQUIRED_VALUES)) {
    process.env[key] = value;
  }
}

function captureEnvError(): AppError {
  try {
    getServerEnv();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    if (error instanceof AppError) return error;
    throw error;
  }
  expect.fail("getServerEnv() should have thrown");
}

beforeEach(() => {
  savedEnv = { ...process.env };
  for (const key of Object.values(SERVER_ENV)) delete process.env[key];
  resetServerEnvCacheForTests();
});

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in savedEnv)) delete process.env[key];
  }
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetServerEnvCacheForTests();
});

describe("getServerEnv", () => {
  it("throws ENV_MISSING listing every missing required variable", () => {
    const error = captureEnvError();
    expect(error.code).toBe("ENV_MISSING");
    expect(error.message).toMatch(/environment/i);

    const variables = error.context.variables;
    expect(Array.isArray(variables)).toBe(true);
    expect((variables as string[]).slice().sort()).toEqual(REQUIRED_NAMES.slice().sort());
  });

  it("reports missing variables through tryGetServerEnv without throwing", () => {
    const result = tryGetServerEnv();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.missing.slice().sort()).toEqual(REQUIRED_NAMES.slice().sort());
    }
  });

  it("parses a complete environment and applies documented defaults", () => {
    setRequiredEnv();
    const env = getServerEnv();

    expect(env[SERVER_ENV.supabaseUrl]).toBe("https://example.supabase.co");
    expect(env[SERVER_ENV.geminiApiKey]).toBe("test-gemini-key");
    expect(env[SERVER_ENV.geminiBaseUrl]).toBe(ENV_DEFAULTS.geminiBaseUrl);
  });

  it("keeps SAHBI_MCP_SECRET optional", () => {
    setRequiredEnv();
    expect(getServerEnv()[SERVER_ENV.sahbiMcpSecret]).toBeUndefined();

    resetServerEnvCacheForTests();
    process.env[SERVER_ENV.sahbiMcpSecret] = "test-mcp-secret";
    expect(getServerEnv()[SERVER_ENV.sahbiMcpSecret]).toBe("test-mcp-secret");
  });

  it("rejects blank required values", () => {
    setRequiredEnv();
    process.env[SERVER_ENV.geminiApiKey] = "   ";

    const error = captureEnvError();
    expect(error.code).toBe("ENV_MISSING");
    expect(error.context.variables).toEqual([SERVER_ENV.geminiApiKey]);
  });

  it("caches the parsed environment until the test cache reset", () => {
    setRequiredEnv();
    expect(getServerEnv()[SERVER_ENV.geminiApiKey]).toBe("test-gemini-key");

    delete process.env[SERVER_ENV.geminiApiKey];
    expect(() => getServerEnv()).not.toThrow();

    resetServerEnvCacheForTests();
    expect(() => getServerEnv()).toThrow(AppError);
  });
});
