import { describe, expect, it } from "vitest";

import { DEFAULT_BOT_CONFIG } from "../defaults";
import {
  CONFIG_CATEGORY_ORDER,
  configCategory,
  configKind,
  isKnownConfigKey,
  validateConfigValue,
} from "../validation";

describe("bot_config typing", () => {
  it("classifies the known setting kinds from their defaults", () => {
    expect(configKind(DEFAULT_BOT_CONFIG["persona.tone"])).toBe("text");
    expect(configKind(DEFAULT_BOT_CONFIG["initiative.topic"])).toBe("list");
    expect(configKind(DEFAULT_BOT_CONFIG["weights.initiative_window_hours"])).toBe("number");
  });

  it("groups keys by category", () => {
    expect(configCategory("persona.tone")).toBe("persona");
    expect(configCategory("copy.welcome")).toBe("copy");
    expect(configCategory("initiative.absence")).toBe("initiative");
    expect(configCategory("weights.initiative_daily_max")).toBe("weights");
    expect(configCategory("plan.pro.price_tnd")).toBe("plans");
    expect(configCategory("something.else")).toBe("other");
    expect(CONFIG_CATEGORY_ORDER).toContain("weights");
  });

  it("knows only the declared keys", () => {
    expect(isKnownConfigKey("persona.tone")).toBe(true);
    expect(isKnownConfigKey("persona.hack")).toBe(false);
  });
});

describe("validateConfigValue", () => {
  it("accepts and trims a text", () => {
    expect(validateConfigValue("persona.tone", "  مباشر وودود  ")).toEqual({
      ok: true,
      value: "مباشر وودود",
    });
  });

  it("rejects an empty or non-string text", () => {
    expect(validateConfigValue("persona.tone", "   ").ok).toBe(false);
    expect(validateConfigValue("persona.tone", 12).ok).toBe(false);
  });

  it("accepts a list of strings, one item per line on the UI side", () => {
    expect(validateConfigValue("initiative.topic", ["  سؤال  ", "اقتراح"])).toEqual({
      ok: true,
      value: ["سؤال", "اقتراح"],
    });
    expect(validateConfigValue("initiative.topic", []).ok).toBe(false);
    expect(validateConfigValue("initiative.topic", ["ok", 3]).ok).toBe(false);
    expect(validateConfigValue("initiative.topic", "not a list").ok).toBe(false);
  });

  it("accepts a positive number and rejects bad ones", () => {
    expect(validateConfigValue("weights.initiative_window_hours", 20)).toEqual({
      ok: true,
      value: 20,
    });
    expect(validateConfigValue("weights.initiative_window_hours", -1).ok).toBe(false);
    expect(validateConfigValue("weights.initiative_window_hours", "20").ok).toBe(false);
    expect(validateConfigValue("weights.initiative_window_hours", Number.NaN).ok).toBe(false);
  });

  it("accepts a boolean switch and rejects strings", () => {
    expect(configKind(DEFAULT_BOT_CONFIG["initiative.enabled"])).toBe("boolean");
    expect(validateConfigValue("initiative.enabled", false)).toEqual({
      ok: true,
      value: false,
    });
    expect(validateConfigValue("initiative.enabled", "true").ok).toBe(false);
    expect(validateConfigValue("initiative.enabled", 1).ok).toBe(false);
  });

  it("rejects unknown keys", () => {
    expect(validateConfigValue("persona.hack", "x").ok).toBe(false);
  });
});
