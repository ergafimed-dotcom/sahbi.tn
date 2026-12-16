import { describe, expect, it } from "vitest";

import {
  PUBLISH_HTTP_TIMEOUT_MS,
  PUBLISH_VERIFY_DELAYS_MS,
  PUBLISH_VERIFY_HTTP_TIMEOUT_MS,
} from "@/lib/pages/publisher";
import {
  PAGE_GENERATION_TIMEOUT_MS,
  PAGE_PUBLISH_RESERVE_MS,
  WHATSAPP_ROUTE_MAX_MS,
} from "@/whatsapp/budgets";

describe("whatsapp time budget", () => {
  it("never lets generation eat the 60s route", () => {
    // Generation + the publish reserve fit inside the platform ceiling.
    expect(PAGE_GENERATION_TIMEOUT_MS + PAGE_PUBLISH_RESERVE_MS).toBeLessThanOrEqual(
      WHATSAPP_ROUTE_MAX_MS,
    );
    // Generation is not the whole route: at least half stays for the rest.
    expect(PAGE_GENERATION_TIMEOUT_MS).toBeLessThan(WHATSAPP_ROUTE_MAX_MS / 2);
  });

  it("fits the worst-case publish path in the reserve", () => {
    // Two hosts (primary then fallback), then the verification reads and
    // their waits: the pathological case must still fit in the reserve.
    const verifyWorstMs =
      PUBLISH_VERIFY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0) +
      PUBLISH_VERIFY_DELAYS_MS.length * PUBLISH_VERIFY_HTTP_TIMEOUT_MS;
    const publishWorstMs = 2 * PUBLISH_HTTP_TIMEOUT_MS + verifyWorstMs;
    expect(publishWorstMs).toBeLessThanOrEqual(PAGE_PUBLISH_RESERVE_MS);
  });
});
