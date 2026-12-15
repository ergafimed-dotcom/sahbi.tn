import { describe, expect, it } from "vitest";

import {
  CHUNK_PAUSE_MAX_MS,
  CHUNK_PAUSE_MS,
  chunkPauseMs,
  readBeforeTypingMs,
} from "@/whatsapp/rhythm";

describe("chunkPauseMs", () => {
  it("starts well above the old machine-gun pace", () => {
    expect(CHUNK_PAUSE_MS).toBeGreaterThanOrEqual(800);
    expect(chunkPauseMs(1)).toBe(CHUNK_PAUSE_MS);
  });

  it("clamps a missing or nonsensical index to the base pause", () => {
    expect(chunkPauseMs(0)).toBe(CHUNK_PAUSE_MS);
    expect(chunkPauseMs(-3)).toBe(CHUNK_PAUSE_MS);
    expect(chunkPauseMs(Number.NaN)).toBe(CHUNK_PAUSE_MS);
    expect(chunkPauseMs(Number.POSITIVE_INFINITY)).toBe(CHUNK_PAUSE_MS);
  });

  it("grows batch after batch with a clear ceiling", () => {
    expect(chunkPauseMs(1)).toBe(900);
    expect(chunkPauseMs(2)).toBe(1_050);
    expect(chunkPauseMs(3)).toBe(1_200);
    expect(chunkPauseMs(4)).toBe(1_350);
    expect(chunkPauseMs(5)).toBe(CHUNK_PAUSE_MAX_MS);
    expect(CHUNK_PAUSE_MAX_MS).toBe(1_400);
  });

  it("is monotonic and never exceeds the cap", () => {
    let previous = 0;
    for (let index = 1; index <= 200; index += 1) {
      const pause = chunkPauseMs(index);
      expect(pause).toBeGreaterThanOrEqual(previous);
      expect(pause).toBeLessThanOrEqual(CHUNK_PAUSE_MAX_MS);
      previous = pause;
    }
  });
});

describe("readBeforeTypingMs", () => {
  it("grows with the message length and stays bounded", () => {
    expect(readBeforeTypingMs("")).toBe(400);
    expect(readBeforeTypingMs("a")).toBe(406);
    expect(readBeforeTypingMs("a".repeat(10_000))).toBe(1_500);
  });
});
