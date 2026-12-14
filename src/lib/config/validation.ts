/**
 * Bot configuration typing and validation (pure, client-safe).
 *
 * One place decides the kind of each setting (text, list of texts, number)
 * from its default value, checks an incoming value before it reaches the
 * database, and groups keys for the admin UI.
 */

import { DEFAULT_BOT_CONFIG } from "./defaults";

export type ConfigKind = "text" | "list" | "number" | "boolean";

export type ConfigCategory =
  | "persona"
  | "copy"
  | "initiative"
  | "weights"
  | "plans"
  | "other";

/** Display order of the categories in the admin UI. */
export const CONFIG_CATEGORY_ORDER: readonly ConfigCategory[] = [
  "persona",
  "copy",
  "initiative",
  "weights",
  "plans",
  "other",
];

export const CONFIG_CATEGORY_LABELS: Record<ConfigCategory, { fr: string; ar: string }> = {
  persona: { fr: "Personnalité", ar: "الشخصية" },
  copy: { fr: "Textes", ar: "النصوص" },
  initiative: { fr: "Initiatives", ar: "المبادرات" },
  weights: { fr: "Poids & limites", ar: "الأوزان والحدود" },
  plans: { fr: "Plans & prix", ar: "الباقات والأسعار" },
  other: { fr: "Autre", ar: "أخرى" },
};

export function configCategory(key: string): ConfigCategory {
  switch (key.split(".")[0]) {
    case "persona":
      return "persona";
    case "copy":
      return "copy";
    case "initiative":
      return "initiative";
    case "weights":
      return "weights";
    case "plan":
      return "plans";
    default:
      return "other";
  }
}

export function configKind(defaultValue: unknown): ConfigKind {
  if (typeof defaultValue === "number") return "number";
  if (typeof defaultValue === "boolean") return "boolean";
  if (Array.isArray(defaultValue)) return "list";
  return "text";
}

export function isKnownConfigKey(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(DEFAULT_BOT_CONFIG, key);
}

export type ConfigValidation =
  | { ok: true; value: string | number | boolean | string[] }
  | { ok: false; error: string };

const MAX_TEXT = 4000;
const MAX_LIST_ITEMS = 20;
const MAX_LIST_ITEM = 1000;

/** Type-checks one value against the default of its key. */
export function validateConfigValue(key: string, value: unknown): ConfigValidation {
  if (!isKnownConfigKey(key)) {
    return { ok: false, error: `Clé inconnue : ${key}` };
  }

  const kind = configKind(DEFAULT_BOT_CONFIG[key]);

  if (kind === "number") {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      return { ok: false, error: "Nombre positif attendu." };
    }
    return { ok: true, value };
  }

  if (kind === "boolean") {
    if (typeof value !== "boolean") {
      return { ok: false, error: "Booléen attendu (true / false)." };
    }
    return { ok: true, value };
  }

  if (kind === "list") {
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_LIST_ITEMS) {
      return { ok: false, error: `Liste de 1 à ${MAX_LIST_ITEMS} éléments attendue.` };
    }
    const items: string[] = [];
    for (const item of value) {
      if (typeof item !== "string") {
        return { ok: false, error: "Chaque élément doit être un texte." };
      }
      const text = item.trim();
      if (text.length === 0 || text.length > MAX_LIST_ITEM) {
        return {
          ok: false,
          error: `Chaque élément doit faire 1 à ${MAX_LIST_ITEM} caractères.`,
        };
      }
      items.push(text);
    }
    return { ok: true, value: items };
  }

  if (typeof value !== "string") {
    return { ok: false, error: "Texte attendu." };
  }
  const text = value.trim();
  if (text.length === 0 || text.length > MAX_TEXT) {
    return { ok: false, error: `Texte de 1 à ${MAX_TEXT} caractères attendu.` };
  }
  return { ok: true, value: text };
}
