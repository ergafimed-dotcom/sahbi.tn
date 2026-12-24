/**
 * Phone number normalization shared by the landing page (wa.me CTA) and the
 * webhook (sender identity). Default country code is Tunisia (+216).
 */

export const DEFAULT_COUNTRY_CODE = "+216";

const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

export type PhoneParseError = "EMPTY" | "INVALID";

export type PhoneParseResult =
  | { ok: true; e164: string }
  | { ok: false; error: PhoneParseError };

/**
 * Accepts local Tunisian numbers ("50 123 456"), international ones
 * ("+33 6 12 34 56 78"), "00"-prefixed dialing forms and already-E.164 input.
 */
export function normalizePhone(
  input: string,
  defaultCountryCode: string = DEFAULT_COUNTRY_CODE,
): PhoneParseResult {
  const trimmed = input.trim();
  if (trimmed.length === 0) return { ok: false, error: "EMPTY" };

  const cleaned = trimmed.replace(/[^\d+]/g, "");
  if (!/^\+?\d+$/.test(cleaned)) return { ok: false, error: "INVALID" };

  const digits = cleaned.startsWith("+") ? cleaned.slice(1) : cleaned;
  if (digits.length === 0) return { ok: false, error: "INVALID" };

  const countryDigits = defaultCountryCode.replace(/\D/g, "");
  let e164Digits: string;

  if (trimmed.startsWith("+")) {
    e164Digits = digits;
  } else if (trimmed.startsWith("00")) {
    e164Digits = digits.slice(2);
  } else if (digits.startsWith(countryDigits) && digits.length > countryDigits.length + 7) {
    // Already includes the country code, just missing the leading "+".
    e164Digits = digits;
  } else if (digits.startsWith("0")) {
    e164Digits = countryDigits + digits.replace(/^0+/, "");
  } else {
    e164Digits = countryDigits + digits;
  }

  const e164 = `+${e164Digits}`;
  return E164_PATTERN.test(e164) ? { ok: true, e164 } : { ok: false, error: "INVALID" };
}

/** Masks a phone number for logs, e.g. +21650123456 -> +216****56. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length <= 5) return "***";
  return `${phone.trim().startsWith("+") ? "+" : ""}${digits.slice(0, 3)}****${digits.slice(-2)}`;
}

/**
 * Tolerant identity match: exact digits, or the national part when one side
 * omits the country code (identities were stored in several formats).
 */
export function phoneMatches(stored: string, typed: string): boolean {
  const a = stored.replace(/\D/g, "");
  const b = typed.replace(/\D/g, "");
  if (!a || !b) return false;
  if (a === b) return true;
  if (b.length >= 8 && a.endsWith(b)) return true;
  if (a.length >= 8 && b.endsWith(a)) return true;
  return false;
}

/** Builds a wa.me deep link; `e164` may include "+" and separators. */
export function toWaMeLink(e164: string, message?: string): string {
  const digits = e164.replace(/\D/g, "");
  const base = `https://wa.me/${digits}`;
  return message && message.length > 0
    ? `${base}?text=${encodeURIComponent(message)}`
    : base;
}
