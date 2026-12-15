import { describe, expect, it } from "vitest";

import {
  keysForTask,
  parseGeminiKeys,
  parseModelList,
  parseProviderKeys,
  parseRoleMap,
  resolveFreeModels,
  resolvePaidModels,
  type KeyPool,
} from "@/lib/ai/keys";

describe("parseGeminiKeys", () => {
  it("keeps order, trims and de-duplicates", () => {
    expect(parseGeminiKeys(" a, b ,a, ", undefined)).toEqual([
      { alias: "gemini#1", value: "a" },
      { alias: "gemini#2", value: "b" },
    ]);
  });

  it("falls back to the single legacy key", () => {
    expect(parseGeminiKeys(undefined, "legacy")).toEqual([
      { alias: "gemini#1", value: "legacy" },
    ]);
  });

  it("returns nothing when neither is configured", () => {
    expect(parseGeminiKeys(undefined, "  ")).toEqual([]);
  });
});

describe("parseRoleMap", () => {
  it("keeps known roles with a valid 1-based index only", () => {
    expect(parseRoleMap("chat=2,audio=9,nope=1,vision=x,writing=0", 2)).toEqual({
      chat: 2,
    });
  });

  it("ignores everything without keys", () => {
    expect(parseRoleMap("chat=1", 0)).toEqual({});
    expect(parseRoleMap(undefined, 3)).toEqual({});
  });
});

describe("keysForTask", () => {
  const pool: KeyPool = {
    gemini: [
      { alias: "gemini#1", value: "k1" },
      { alias: "gemini#2", value: "k2" },
      { alias: "gemini#3", value: "k3" },
    ],
    roles: { chat: 2 },
  };

  it("puts the role's key first, then every other key", () => {
    expect(keysForTask(pool, "chat").map((key) => key.alias)).toEqual([
      "gemini#2",
      "gemini#1",
      "gemini#3",
    ]);
  });

  it("uses the first key when the task has no role", () => {
    expect(keysForTask(pool, "audio").map((key) => key.alias)).toEqual([
      "gemini#1",
      "gemini#2",
      "gemini#3",
    ]);
  });

  it("is empty without any key", () => {
    expect(keysForTask({ gemini: [], roles: {} }, "chat")).toEqual([]);
  });
});

describe("parseProviderKeys", () => {
  it("splits, trims, de-duplicates and aliases in order", () => {
    expect(parseProviderKeys("groq", " a, b ,a,, ")).toEqual([
      { alias: "groq#1", value: "a" },
      { alias: "groq#2", value: "b" },
    ]);
  });

  it("is empty without a value", () => {
    expect(parseProviderKeys("groq", undefined)).toEqual([]);
    expect(parseProviderKeys("groq", "   ")).toEqual([]);
  });
});

describe("model lists", () => {
  it("uses the same trim + de-duplicate syntax as keys", () => {
    expect(parseModelList(" a, b ,a, ")).toEqual(["a", "b"]);
    expect(parseModelList(undefined)).toEqual([]);
  });

  it("prefers the list variable, then the single legacy variable", () => {
    expect(resolveFreeModels("one:free,two:free", "legacy:free").map((m) => m.id)).toEqual([
      "one:free",
      "two:free",
    ]);
    expect(resolveFreeModels(undefined, "legacy:free").map((m) => m.id)).toEqual([
      "legacy:free",
    ]);
  });

  it("falls back to the tested free matrix and keeps each reasoning fix", () => {
    const models = resolveFreeModels(undefined, undefined);
    expect(models.map((model) => model.id)).toEqual([
      "nvidia/nemotron-3-ultra-550b-a55b:free",
      "meta/muse-ember-1.1:free",
      "openrouter/free",
    ]);
    expect(models[1]).toEqual({
      id: "meta/muse-ember-1.1:free",
      reasoningEffort: "low",
    });
  });

  it("never charges a paid model unless it is configured", () => {
    expect(resolvePaidModels(undefined, undefined)).toEqual([]);
    expect(resolvePaidModels("paid-a,paid-b", "legacy")).toEqual(["paid-a", "paid-b"]);
    expect(resolvePaidModels(undefined, "legacy")).toEqual(["legacy"]);
  });
});
