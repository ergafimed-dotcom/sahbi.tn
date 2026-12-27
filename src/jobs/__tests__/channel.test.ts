import { describe, expect, it } from "vitest";

import {
  channelFromSource,
  jobReminderChannel,
  normalizeReminderChannel,
} from "@/jobs/channel";

describe("reminder channels", () => {
  it("normalizes explicit channels", () => {
    expect(normalizeReminderChannel("telegram")).toBe("telegram");
    expect(normalizeReminderChannel(" Telegram ")).toBe("telegram");
    expect(normalizeReminderChannel("whatsapp")).toBe("whatsapp");
    expect(normalizeReminderChannel("site")).toBe("whatsapp");
    expect(normalizeReminderChannel("email")).toBeUndefined();
    expect(normalizeReminderChannel(undefined)).toBeUndefined();
  });

  it("infers the channel from a stored source label", () => {
    expect(channelFromSource("telegram:brain")).toBe("telegram");
    expect(channelFromSource("whatsapp:brain")).toBe("whatsapp");
    expect(channelFromSource("site")).toBe("whatsapp");
    expect(channelFromSource("mcp:openbot:main")).toBeUndefined();
  });

  it("reads the channel carried by a scheduled job payload", () => {
    expect(jobReminderChannel({ commitment_id: "c1", channel: "telegram" })).toBe(
      "telegram",
    );
    expect(jobReminderChannel({ commitment_id: "c1" })).toBeUndefined();
    expect(jobReminderChannel({ channel: 42 })).toBeUndefined();
  });
});
