import { describe, expect, it } from "vitest";

import { pairWithFallback, parseSecretList } from "@/lib/env/list";

describe("parseSecretList", () => {
  it("splits a comma list, trims and keeps order", () => {
    expect(parseSecretList(" k1, k2 ,k3 ")).toEqual(["k1", "k2", "k3"]);
  });

  it("drops empty entries and duplicates", () => {
    expect(parseSecretList("k1,,k1, ,k2,")).toEqual(["k1", "k2"]);
  });

  it("is empty for nothing", () => {
    expect(parseSecretList(undefined)).toEqual([]);
    expect(parseSecretList(null)).toEqual([]);
    expect(parseSecretList("  ")).toEqual([]);
  });
});

describe("pairWithFallback", () => {
  it("gives every key the single region", () => {
    expect(pairWithFallback(["k1", "k2"], ["westeurope"])).toEqual([
      { value: "k1", fallback: "westeurope" },
      { value: "k2", fallback: "westeurope" },
    ]);
  });

  it("pairs regions with keys by position", () => {
    expect(pairWithFallback(["k1", "k2"], ["westeurope", "francecentral"])).toEqual([
      { value: "k1", fallback: "westeurope" },
      { value: "k2", fallback: "francecentral" },
    ]);
  });

  it("reuses the first region for extra keys", () => {
    expect(pairWithFallback(["k1", "k2"], ["westeurope"])[1]?.fallback).toBe("westeurope");
  });

  it("pairs nothing when one side is empty", () => {
    expect(pairWithFallback([], ["westeurope"])).toEqual([]);
    expect(pairWithFallback(["k1"], [])).toEqual([]);
  });
});
