import { describe, expect, it } from "vitest";

import { getAlternativeChannels } from "@/lib/alternative-channels";

describe("alternative channels", () => {
  it("lists Telegram first, then the open-source options", () => {
    const channels = getAlternativeChannels();

    expect(channels.map((channel) => channel.id)).toEqual(["telegram", "signal", "element"]);
    expect(channels.map((channel) => channel.name)).toEqual([
      "Telegram",
      "Signal",
      "Element X",
    ]);
  });

  it("never offers closed enterprise tools as quick-connect channels", () => {
    const serialized = JSON.stringify(getAlternativeChannels()).toLowerCase();

    for (const forbidden of ["connecteam", "teams", "slack", "zoom"]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it("has no link until one is configured", () => {
    for (const channel of getAlternativeChannels()) {
      expect(channel.href).toBeNull();
    }
  });

  it("uses configured links and ignores blank ones", () => {
    const channels = getAlternativeChannels({
      telegramUrl: " https://t.me/sahbi ",
      signalUrl: "   ",
      elementUrl: "https://matrix.to/#/#sahbi:matrix.org",
    });

    expect(channels.find((channel) => channel.id === "telegram")?.href).toBe(
      "https://t.me/sahbi",
    );
    expect(channels.find((channel) => channel.id === "signal")?.href).toBeNull();
    expect(channels.find((channel) => channel.id === "element")?.href).toBe(
      "https://matrix.to/#/#sahbi:matrix.org",
    );
  });

  it("states automation limits and accurate connection steps", () => {
    const channels = getAlternativeChannels();
    const telegram = channels.find((channel) => channel.id === "telegram");
    const signal = channels.find((channel) => channel.id === "signal");
    const element = channels.find((channel) => channel.id === "element");

    expect(telegram?.connection_note.toLowerCase()).toContain("bot");
    expect(telegram?.connection_note.toLowerCase()).toContain("webhook");
    expect(signal?.connection_note.toLowerCase()).toContain("invitation");
    expect(element?.connection_note.toLowerCase()).toContain("matrix");

    expect(channels.filter((channel) => channel.open_source).map((channel) => channel.id)).toEqual(
      ["signal", "element"],
    );
  });
});
