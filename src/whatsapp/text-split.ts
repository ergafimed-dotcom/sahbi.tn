/**
 * Semantic splitting for long WhatsApp replies.
 *
 * A long answer is cut at sentence ends when possible, then at whitespace,
 * and only an unbreakable token longer than the platform limit is split by
 * code points (an emoji is never cut in half). Chunks never exceed the limit,
 * join back to the exact input, and are balanced toward equal sizes so the
 * last batch is not a one-line stub.
 */

function cpLength(text: string): number {
  return Array.from(text).length;
}

/** Splits an over-long token into balanced code-point pieces. */
function hardSplit(token: string, limit: number): string[] {
  const chars = Array.from(token);
  const count = Math.ceil(chars.length / limit);
  const base = Math.floor(chars.length / count);
  const remainder = chars.length % count;
  const pieces: string[] = [];
  let index = 0;
  for (let piece = 0; piece < count; piece += 1) {
    const size = base + (piece < remainder ? 1 : 0);
    pieces.push(chars.slice(index, index + size).join(""));
    index += size;
  }
  return pieces;
}

/** Whitespace runs and words, preserving the exact text. */
function wordUnits(text: string): string[] {
  return text.match(/\s+|\S+/g) ?? [];
}

/**
 * Cuts at sentence boundaries: a run of `. ! ? ؟ …` followed by whitespace
 * or the end of the text. Dots inside a URL, an e-mail or a decimal number are
 * not boundaries. Concatenating the units gives the input back exactly.
 */
function sentenceUnits(text: string): string[] {
  const protectedRanges: Array<[number, number]> = [];
  for (const match of text.matchAll(/(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+/gi)) {
    const start = match.index ?? 0;
    protectedRanges.push([start, start + match[0].length]);
  }
  const isProtected = (index: number): boolean =>
    protectedRanges.some(([start, end]) => index >= start && index < end);

  const units: string[] = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (!".!?؟…".includes(char)) continue;
    if (isProtected(index)) continue;
    if (
      char === "." &&
      /\d/.test(text[index - 1] ?? "") &&
      /\d/.test(text[index + 1] ?? "")
    ) {
      continue;
    }

    let end = index + 1;
    while (end < text.length && ".!?؟…".includes(text[end]!)) end += 1;
    if (end < text.length && !/\s/.test(text[end]!)) continue;
    while (end < text.length && /\s/.test(text[end]!)) end += 1;
    units.push(text.slice(start, end));
    start = end;
    index = end - 1;
  }
  if (start < text.length) units.push(text.slice(start));
  return units;
}

/**
 * Splits `text` into chunks of at most `limit` code points, preferring
 * sentence boundaries and never cutting a word, URL or number in the middle.
 */
export function splitMessage(text: string, limit: number): string[] {
  if (limit <= 0) throw new Error("limit must be positive");
  const total = cpLength(text);
  if (total === 0) return [""];
  if (total <= limit) return [text];

  // Atomic pieces: whole sentences when they fit, otherwise their words,
  // otherwise a balanced hard split of an unbreakable token.
  const pieces: string[] = [];
  for (const unit of sentenceUnits(text)) {
    if (cpLength(unit) <= limit) {
      pieces.push(unit);
      continue;
    }
    for (const word of wordUnits(unit)) {
      if (cpLength(word) <= limit) pieces.push(word);
      else pieces.push(...hardSplit(word, limit));
    }
  }

  // Pack toward the ideal chunk size, never past the hard limit.
  const chunkCount = Math.ceil(total / limit);
  const target = Math.ceil(total / chunkCount);
  const chunks: string[] = [];
  let current = "";
  let currentLength = 0;
  for (const piece of pieces) {
    const pieceLength = cpLength(piece);
    if (currentLength > 0 && currentLength + pieceLength > limit) {
      chunks.push(current);
      current = "";
      currentLength = 0;
    } else if (
      currentLength > 0 &&
      currentLength >= target &&
      currentLength + pieceLength > target
    ) {
      chunks.push(current);
      current = "";
      currentLength = 0;
    }
    current += piece;
    currentLength += pieceLength;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}
