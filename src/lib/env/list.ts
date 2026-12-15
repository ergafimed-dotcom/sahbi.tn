/**
 * Secret lists: several keys can be given in one variable, comma separated
 * (`OPENROUTER_API_KEY=key1,key2`). Values stay in the environment and in the
 * caller's memory only: they are never logged, never returned to a client and
 * never written to the database.
 *
 * Trimming keeps a value pasted from a text file or a spreadsheet usable;
 * de-duplication avoids burning two attempts on the same key.
 */
export function parseSecretList(raw: string | undefined | null): string[] {
  const seen = new Set<string>();
  const values: string[] = [];
  for (const part of (raw ?? "").split(",")) {
    const value = part.trim();
    if (value.length === 0 || seen.has(value)) continue;
    seen.add(value);
    values.push(value);
  }
  return values;
}

/**
 * Pairs a key list with a region list:
 *  - one region serves every key;
 *  - N regions pair with N keys by position;
 *  - extra keys inherit the first region instead of being dropped silently.
 * An empty list on either side pairs nothing.
 */
export function pairWithFallback(
  items: readonly string[],
  fallbacks: readonly string[],
): Array<{ value: string; fallback: string }> {
  if (items.length === 0 || fallbacks.length === 0) return [];
  return items.map((value, index) => ({
    value,
    fallback: fallbacks.length === 1 ? fallbacks[0]! : (fallbacks[index] ?? fallbacks[0]!),
  }));
}
