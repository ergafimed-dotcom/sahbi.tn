import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/contracts/errors";
import type { VoiceBudget, VoiceSynthesisProvider } from "@/lib/contracts/voice";
import { synthesizeVoiceReply } from "@/lib/voice/reply";
import { voiceBudget } from "@/lib/voice/plan";
import type { SpeechSynthesizer } from "@/lib/voice/providers";
import type { VoiceBudgetStore } from "@/lib/voice/store";

function fakeStore(total = 120, used = 0) {
  let current = voiceBudget(total, used);
  const claims: number[] = [];
  const settlements: Array<[number, number]> = [];
  const store: VoiceBudgetStore & {
    claims: number[];
    settlements: Array<[number, number]>;
  } = {
    claims,
    settlements,
    async status(): Promise<VoiceBudget> {
      return current;
    },
    async claim(_userId, seconds) {
      const grantedSeconds = Math.min(seconds, current.remainingSeconds);
      current = voiceBudget(total, current.usedSeconds + grantedSeconds);
      claims.push(grantedSeconds);
      return { grantedSeconds, budget: current };
    },
    async settle(_userId, reservedSeconds, actualSeconds) {
      settlements.push([reservedSeconds, actualSeconds]);
      current = voiceBudget(
        total,
        Math.max(0, current.usedSeconds - Math.max(0, reservedSeconds - actualSeconds)),
      );
      return current;
    },
  };
  return store;
}

function fakeSynth(
  provider: VoiceSynthesisProvider,
  impl?: SpeechSynthesizer["synthesize"],
): SpeechSynthesizer {
  return {
    provider,
    voice: "ar-TN-HediNeural",
    synthesize:
      impl ??
      (async () => ({
        bytes: new Uint8Array([1, 2, 3]),
        mimeType: "audio/mpeg",
        provider,
        voice: "ar-TN-HediNeural",
      })),
  };
}

const TEXT = "باهي، نمشي توة ونكلمك بعد.";

describe("synthesizeVoiceReply", () => {
  it("stays unavailable when no provider is configured", async () => {
    const outcome = await synthesizeVoiceReply(
      { userId: "u1", text: TEXT },
      { budgets: fakeStore(), synthesizers: [] },
    );
    expect(outcome).toEqual({ status: "unavailable", reason: "no-provider" });
  });

  it("refuses when the allowance is below the minimum clip", async () => {
    const outcome = await synthesizeVoiceReply(
      { userId: "u1", text: TEXT },
      {
        budgets: fakeStore(120, 118),
        synthesizers: [fakeSynth("azure")],
        measureSeconds: () => 2,
      },
    );
    expect(outcome.status).toBe("exhausted");
    if (outcome.status === "exhausted") {
      expect(outcome.budget.remainingSeconds).toBe(2);
    }
  });

  it("reserves, synthesizes and settles on the measured seconds", async () => {
    const store = fakeStore();
    const outcome = await synthesizeVoiceReply(
      { userId: "u1", text: TEXT },
      {
        budgets: store,
        synthesizers: [fakeSynth("azure")],
        measureSeconds: () => 2.5,
      },
    );

    expect(outcome.status).toBe("ready");
    if (outcome.status !== "ready") return;
    expect(outcome.result.clips).toHaveLength(1);
    expect(outcome.result.spentSeconds).toBe(2.5);
    expect(outcome.result.provider).toBe("azure");
    expect(outcome.result.budget.remainingSeconds).toBe(117.5);
    expect(store.claims[0]).toBeGreaterThan(2.5);
    expect(store.settlements[0]?.[1]).toBe(2.5);
  });

  it("falls back to the next provider when the first one fails", async () => {
    const first = fakeSynth("azure", async () => {
      throw new AppError("VOICE_ERROR", "azure down", { retryable: true });
    });
    const outcome = await synthesizeVoiceReply(
      { userId: "u1", text: TEXT },
      {
        budgets: fakeStore(),
        synthesizers: [first, fakeSynth("edge")],
        measureSeconds: () => 2,
      },
    );
    expect(outcome.status).toBe("ready");
    if (outcome.status === "ready") expect(outcome.result.provider).toBe("edge");
  });

  it("refunds the whole reservation when every provider fails", async () => {
    const store = fakeStore();
    const failing = () =>
      fakeSynth("azure", async () => {
        throw new AppError("VOICE_ERROR", "down");
      });
    await expect(
      synthesizeVoiceReply(
        { userId: "u1", text: TEXT },
        { budgets: store, synthesizers: [failing()], measureSeconds: () => 2 },
      ),
    ).rejects.toThrow("down");
    expect(store.settlements.at(-1)?.[1]).toBe(0);
    const status = await store.status("u1");
    expect(status.usedSeconds).toBe(0);
  });
});
