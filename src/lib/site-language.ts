/**
 * Language of the public website pages.
 *
 * French is the default; `?lang=ar` renders the simplified Arabic variant
 * (Tunisian press style, close to how Sahbi speaks). Pure and isomorphic.
 */

export type SiteLang = "fr" | "ar";

export function siteLang(value: string | string[] | undefined): SiteLang {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "ar" ? "ar" : "fr";
}

export function langDir(lang: SiteLang): "ltr" | "rtl" {
  return lang === "ar" ? "rtl" : "ltr";
}
