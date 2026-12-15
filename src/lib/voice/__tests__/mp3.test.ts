import { describe, expect, it } from "vitest";

import { measureMp3Seconds } from "@/lib/voice/mp3";

/** One MPEG1 Layer III frame, 128 kbps, 44.1 kHz, no padding: 417 bytes. */
function frame(): Uint8Array {
  const bytes = new Uint8Array(417);
  bytes[0] = 0xff;
  bytes[1] = 0xfb; // MPEG1, Layer III, no CRC
  bytes[2] = 0x90; // 128 kbps, 44.1 kHz, no padding
  bytes[3] = 0x00;
  return bytes;
}

function join(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

describe("measureMp3Seconds", () => {
  it("sums real frame durations", () => {
    const seconds = measureMp3Seconds(join(frame(), frame(), frame()));
    // 3 * 1152 / 44100 = 0.0783 s
    expect(seconds).toBeCloseTo(0.08, 2);
  });

  it("skips an ID3v2 tag", () => {
    const id3 = new Uint8Array(10);
    id3.set([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    const seconds = measureMp3Seconds(join(id3, frame(), frame()));
    expect(seconds).toBeCloseTo(0.05, 2);
  });

  it("returns null when there is no MP3 frame", () => {
    expect(measureMp3Seconds(new Uint8Array([1, 2, 3, 4]))).toBeNull();
    expect(measureMp3Seconds(new Uint8Array())).toBeNull();
  });

  it("ignores a truncated trailing frame", () => {
    const truncated = frame().slice(0, 100);
    const seconds = measureMp3Seconds(join(frame(), truncated));
    expect(seconds).toBeCloseTo(0.03, 2);
  });
});
