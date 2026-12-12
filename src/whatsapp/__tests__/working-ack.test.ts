import { beforeEach, describe, expect, it } from "vitest";

import {
  pickWorkingAck,
  resetWorkingAckForTests,
  WORKING_ACK_PHRASES,
} from "../working-ack";

describe("pickWorkingAck", () => {
  beforeEach(() => resetWorkingAckForTests());

  it("always returns a pooled phrase", () => {
    for (let i = 0; i < 20; i++) {
      expect(WORKING_ACK_PHRASES).toContain(pickWorkingAck(`wamid.${i}`, "+21620000000"));
    }
  });

  it("never repeats the same phrase twice in a row for one phone", () => {
    let previous = pickWorkingAck("first", "+21620000001");
    for (let i = 0; i < 20; i++) {
      const next = pickWorkingAck(`next-${i}`, "+21620000001");
      expect(next).not.toBe(previous);
      previous = next;
    }
  });

  it("is deterministic without a phone", () => {
    expect(pickWorkingAck("same")).toBe(pickWorkingAck("same"));
  });
});
