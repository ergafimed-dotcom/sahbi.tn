/**
 * Minimal MP3 duration reader (Layer III, the format Azure and edge-tts
 * return). It walks the frame headers and sums the real frame durations, so
 * the voice allowance is charged on produced audio, not on a guess.
 *
 * Anything unparsable returns null: the caller then falls back to the
 * planner's estimate instead of charging zero.
 */

const BITRATES_V1 = [
  0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320,
] as const;
const BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] as const;
const SAMPLE_RATES_V1 = [44_100, 48_000, 32_000] as const;
const SAMPLE_RATES_V2 = [22_050, 24_000, 16_000] as const;
const SAMPLE_RATES_V25 = [11_025, 12_000, 8_000] as const;

/** Offset after an ID3v2 tag, or 0 when there is none. */
function id3Offset(bytes: Uint8Array): number {
  if (bytes.length < 10) return 0;
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return 0; // "ID3"
  const size =
    ((bytes[6]! & 0x7f) << 21) |
    ((bytes[7]! & 0x7f) << 14) |
    ((bytes[8]! & 0x7f) << 7) |
    (bytes[9]! & 0x7f);
  const footer = (bytes[5]! & 0x10) !== 0 ? 10 : 0;
  return Math.min(bytes.length, 10 + size + footer);
}

function findSync(bytes: Uint8Array, from: number, to: number): number {
  for (let index = from; index + 1 < to; index += 1) {
    if (bytes[index] === 0xff && (bytes[index + 1]! & 0xe0) === 0xe0) return index;
  }
  return -1;
}

export function measureMp3Seconds(bytes: Uint8Array): number | null {
  let offset = id3Offset(bytes);
  let frames = 0;
  let seconds = 0;

  while (offset + 4 <= bytes.length && frames < 200_000) {
    if (bytes[offset] !== 0xff || (bytes[offset + 1]! & 0xe0) !== 0xe0) {
      const next = findSync(bytes, offset + 1, Math.min(bytes.length, offset + 4_096));
      if (next < 0) break;
      offset = next;
      continue;
    }

    const b1 = bytes[offset + 1]!;
    const b2 = bytes[offset + 2]!;
    const versionBits = (b1 >> 3) & 0x3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
    const layerBits = (b1 >> 1) & 0x3; // 1 = Layer III
    if (versionBits === 1 || layerBits !== 1) {
      offset += 1;
      continue;
    }

    const bitrateIndex = (b2 >> 4) & 0xf;
    const sampleRateIndex = (b2 >> 2) & 0x3;
    if (bitrateIndex === 0 || bitrateIndex === 15 || sampleRateIndex === 3) {
      offset += 1;
      continue;
    }

    const mpeg1 = versionBits === 3;
    const bitrate = (mpeg1 ? BITRATES_V1 : BITRATES_V2)[bitrateIndex]! * 1_000;
    const sampleRate = (
      mpeg1
        ? SAMPLE_RATES_V1
        : versionBits === 2
          ? SAMPLE_RATES_V2
          : SAMPLE_RATES_V25
    )[sampleRateIndex]!;
    const padding = (b2 >> 1) & 0x1;
    const frameLength = Math.floor(((mpeg1 ? 144 : 72) * bitrate) / sampleRate) + padding;
    if (frameLength < 24 || offset + frameLength > bytes.length) break;

    seconds += (mpeg1 ? 1_152 : 576) / sampleRate;
    frames += 1;
    offset += frameLength;
  }

  if (frames === 0) return null;
  return Math.round(seconds * 100) / 100;
}
