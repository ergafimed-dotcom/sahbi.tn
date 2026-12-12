/**
 * Reading a COMPOSIO_MULTI_EXECUTE_TOOL result.
 *
 * The payload has `error: null` on success, so a naive string match on
 * `"error"` reports a false failure: inspect the real fields instead.
 */

export function appActionResultFailed(result: unknown): boolean {
  const record = result as
    | {
        error?: unknown;
        data?: {
          error?: unknown;
          results?: Array<{ response?: { successful?: boolean } }>;
        };
      }
    | null
    | undefined;
  if (!record) return true;
  if (record.error) return true;
  if (record.data?.error) return true;
  return (record.data?.results ?? []).some((item) => item.response?.successful === false);
}

/** First Gmail message id returned by a multi-execute result, if any. */
export function appResultMessageId(result: unknown): string | null {
  const record = result as
    | { data?: { results?: Array<{ response?: { data?: { id?: unknown } } }> } }
    | null
    | undefined;
  for (const item of record?.data?.results ?? []) {
    const id = item.response?.data?.id;
    if (typeof id === "string" && id !== "") return id;
  }
  return null;
}
