import { describe, expect, it } from "vitest";

import {
  isBareConfirmation,
  mentionsLinking,
  parseIntegrationRequest,
} from "../integrations";

describe("parseIntegrationRequest", () => {
  it("detects link requests in Arabic, French and English", () => {
    expect(parseIntegrationRequest("اربطلي Gmail متاعي")).toEqual({
      provider: "gmail",
      action: "link",
    });
    expect(parseIntegrationRequest("connect my GitHub please")).toEqual({
      provider: "github",
      action: "link",
    });
    expect(parseIntegrationRequest("je veux lier Canva")).toEqual({
      provider: "canva",
      action: "link",
    });
  });

  it("detects finished connections as confirmations", () => {
    expect(parseIntegrationRequest("تم ربطت Gmail")).toEqual({
      provider: "gmail",
      action: "confirm",
    });
    expect(parseIntegrationRequest("I connected Canva, done")).toEqual({
      provider: "canva",
      action: "confirm",
    });
  });

  it("treats a short yes next to a provider as a confirmation", () => {
    expect(parseIntegrationRequest("نعم على canva")).toEqual({
      provider: "canva",
      action: "confirm",
    });
    expect(parseIntegrationRequest("oui gmail")).toEqual({
      provider: "gmail",
      action: "confirm",
    });
  });

  it("ignores plain mentions and unrelated text", () => {
    expect(parseIntegrationRequest("Gmail متاعي معبي برشا")).toBeNull();
    expect(parseIntegrationRequest("شنوة الطقس اليوم؟")).toBeNull();
  });

  it("recognises bare acknowledgements and generic linking talk", () => {
    expect(isBareConfirmation("تم")).toBe(true);
    expect(isBareConfirmation("done!")).toBe(true);
    expect(isBareConfirmation("تمت العملية بكل سهولة")).toBe(false);
    expect(mentionsLinking("هل يتأكد من الربط")).toBe(true);
    expect(mentionsLinking("شنوة الطقس اليوم؟")).toBe(false);
  });
});
