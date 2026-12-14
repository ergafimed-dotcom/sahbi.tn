import { describe, expect, it } from "vitest";

import { runInitiativeSweep, type InitiativeCandidate } from "../sweep";

const NOW = new Date("2026-12-14T12:00:00Z");
const hoursAgo = (hours: number): string =>
  new Date(NOW.getTime() - hours * 3_600_000).toISOString();

function candidate(overrides: Partial<InitiativeCandidate> = {}): InitiativeCandidate {
  return {
    userId: "user-1",
    phone: "+21656064590",
    credits: 50,
    lastUserMessageAt: hoursAgo(2),
    lastMessageAt: hoursAgo(2),
    lastSentAt: null,
    sentToday: 0,
    lastTemplate: null,
    paused: false,
    name: "محمد",
    topic: "الفاتورة",
    task: null,
    ...overrides,
  };
}

const TEMPLATES = {
  absence: ["يا {name}، وينك؟"],
  topic: ["يا {name}، نتفكر «{topic}»."],
  task: ["يا {name}، {task} مازالت مفتوحة."],
};

describe("runInitiativeSweep", () => {
  it("sends to eligible conversations and records them", async () => {
    const sent: Array<{ to: string; text: string }> = [];
    const recorded: string[] = [];

    const summary = await runInitiativeSweep({
      listCandidates: async () => [candidate()],
      send: async (input) => {
        sent.push(input);
      },
      recordSent: async (input) => {
        recorded.push(`${input.userId}:${input.template}`);
      },
      templates: TEMPLATES,
      now: NOW,
    });

    expect(summary).toEqual({ considered: 1, sent: 1, skipped: 0, failed: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain("الفاتورة");
    expect(recorded).toEqual(["user-1:topic:0"]);
  });

  it("skips outside the 20-hour window, at the cap, when paused, or without credits", async () => {
    const summary = await runInitiativeSweep({
      listCandidates: async () => [
        candidate({ userId: "stale", lastUserMessageAt: hoursAgo(21) }),
        candidate({ userId: "capped", sentToday: 3 }),
        candidate({ userId: "broke", credits: 0 }),
        candidate({ userId: "busy", lastMessageAt: hoursAgo(0.2) }),
        candidate({ userId: "paused", paused: true }),
      ],
      send: async () => {
        throw new Error("must not send");
      },
      recordSent: async () => undefined,
      templates: TEMPLATES,
      now: NOW,
    });

    expect(summary).toEqual({ considered: 5, sent: 0, skipped: 5, failed: 0 });
  });

  it("does nothing when the global switch is off", async () => {
    let listed = false;
    const summary = await runInitiativeSweep({
      listCandidates: async () => {
        listed = true;
        return [candidate()];
      },
      send: async () => {
        throw new Error("must not send");
      },
      recordSent: async () => undefined,
      templates: TEMPLATES,
      now: NOW,
      enabled: false,
    });

    expect(summary).toEqual({ considered: 0, sent: 0, skipped: 0, failed: 0 });
    expect(listed).toBe(false);
  });

  it("keeps going when one send fails", async () => {
    const summary = await runInitiativeSweep({
      listCandidates: async () => [
        candidate({ userId: "fails", phone: "+21611111111" }),
        candidate({ userId: "works", phone: "+21622222222" }),
      ],
      send: async ({ to }) => {
        if (to === "+21611111111") throw new Error("Meta down");
      },
      recordSent: async () => undefined,
      templates: TEMPLATES,
      now: NOW,
    });

    expect(summary).toEqual({ considered: 2, sent: 1, skipped: 0, failed: 1 });
  });
});
