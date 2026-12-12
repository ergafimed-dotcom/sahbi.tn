import { describe, expect, it } from "vitest";

import { parsePageEditRequest, parseWebRequest } from "../web-requests";

describe("parseWebRequest", () => {
  it("recognises page and demo requests", () => {
    expect(parseWebRequest("اعمللي صفحة ويب فيها نموذج اتصال")?.kind).toBe("page");
    expect(parseWebRequest("دير استعراض html + css")?.kind).toBe("page");
    expect(parseWebRequest("build me a landing page for my bakery")?.kind).toBe("page");
  });

  it("leaves explanations alone", () => {
    expect(parseWebRequest("شنوة html")).toBeNull();
    expect(parseWebRequest("كيفاش نتعلم css")).toBeNull();
    expect(parseWebRequest("explique la difference entre flex et grid")).toBeNull();
  });

  it("routes dashboard requests", () => {
    expect(parseWebRequest("وريني لوحتي")).toEqual({ kind: "dashboard" });
    expect(parseWebRequest("dashboard")).toEqual({ kind: "dashboard" });
    expect(parseWebRequest("open my tableau de bord")).toEqual({ kind: "dashboard" });
  });
});

describe("parsePageEditRequest", () => {
  it("recognises edit requests on a page", () => {
    expect(parsePageEditRequest("عدّل صفحتي، بدّل اللون إلى الأزرق")?.instruction).toContain("الأزرق");
    expect(parsePageEditRequest("update my page with a contact form")).not.toBeNull();
    expect(parsePageEditRequest("حسّن الموقع متاعي")).not.toBeNull();
  });

  it("does not steal creation or unrelated requests", () => {
    expect(parsePageEditRequest("اعمللي صفحة ويب جديدة")).toBeNull();
    expect(parsePageEditRequest("عدّل التذكير للسبت")).toBeNull();
    expect(parsePageEditRequest("وريني لوحتي")).toBeNull();
  });
});
