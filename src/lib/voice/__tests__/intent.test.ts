import { describe, expect, it } from "vitest";

import { parseVoiceReplyIntent } from "@/lib/voice/intent";

describe("parseVoiceReplyIntent", () => {
  it("detects an explicit voice request in Tunisian", () => {
    expect(parseVoiceReplyIntent("أجبني بصوتك")).toMatchObject({
      requested: true,
      disabled: false,
    });
    expect(parseVoiceReplyIntent("جاوبني فويس 25 ثانية")).toMatchObject({
      requested: true,
      clipSeconds: 25,
    });
    expect(parseVoiceReplyIntent("رد عليا برسالة صوتية قصيرة")).toMatchObject({
      requested: true,
      clipSeconds: 5,
    });
  });

  it("detects a French voice request", () => {
    expect(parseVoiceReplyIntent("réponds en vocal s'il te plaît")).toMatchObject({
      requested: true,
    });
  });

  it("ignores a mention of an inbound voice note", () => {
    expect(
      parseVoiceReplyIntent("الرسالة الصوتية اللي بعثتلك ما وصلتش"),
    ).toMatchObject({ requested: false });
    expect(parseVoiceReplyIntent("سمعت الفويس متاعك")).toMatchObject({
      requested: false,
    });
  });

  it("lets an explicit negation win", () => {
    expect(parseVoiceReplyIntent("ما تجاوبنيش بصوت، اكتبلي")).toMatchObject({
      requested: false,
      disabled: true,
    });
    expect(parseVoiceReplyIntent("بلا صوت")).toMatchObject({
      requested: false,
      disabled: true,
    });
  });

  it("leaves ordinary messages alone", () => {
    expect(parseVoiceReplyIntent("نحب نمشي للطبيب غدوة")).toMatchObject({
      requested: false,
      disabled: false,
    });
  });

  it("maps short/medium/long to the allowed caps", () => {
    expect(parseVoiceReplyIntent("جاوبني بصوتك، قصير").clipSeconds).toBe(5);
    expect(parseVoiceReplyIntent("جاوبني بصوتك، متوسط").clipSeconds).toBe(15);
    expect(parseVoiceReplyIntent("جاوبني بصوتك، طويل").clipSeconds).toBe(25);
  });
});
