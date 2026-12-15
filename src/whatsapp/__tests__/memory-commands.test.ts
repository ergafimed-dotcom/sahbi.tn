import { describe, expect, it } from "vitest";

import { parseMemoryCommand, parseMinutes } from "../memory-commands";

describe("parseMemoryCommand", () => {
  it("captures a preference to remember", () => {
    expect(parseMemoryCommand("تذكر أني نحب القهوة السادة")).toEqual({
      kind: "remember",
      value: "نحب القهوة السادة",
    });
    expect(parseMemoryCommand("remember that I prefer French")).toEqual({
      kind: "remember",
      value: "I prefer French",
    });
  });

  it("learns the user's name", () => {
    expect(parseMemoryCommand("اسمي أحمد")).toEqual({ kind: "name", value: "أحمد" });
    expect(parseMemoryCommand("je m'appelle Amine")).toEqual({ kind: "name", value: "Amine" });
  });

  it("accepts a name correction and stops at a glued connector", () => {
    expect(parseMemoryCommand("ناديني محمد")).toEqual({ kind: "name", value: "محمد" });
    expect(parseMemoryCommand("call me Med")).toEqual({ kind: "name", value: "Med" });
    expect(parseMemoryCommand("اسمي محمد وعندي مشكل")).toEqual({
      kind: "name",
      value: "محمد",
    });
    expect(parseMemoryCommand("اسمي محمد بن علي")).toEqual({
      kind: "name",
      value: "محمد بن علي",
    });
  });

  it("does not confuse a reminder request with a memory", () => {
    expect(parseMemoryCommand("تذكرني بعد 10 دقائق")).toBeNull();
  });

  it("distinguishes asking from wiping and matching", () => {
    expect(parseMemoryCommand("انسى")).toEqual({ kind: "forget", query: null });
    expect(parseMemoryCommand("انسى كل شيء")).toEqual({ kind: "forget", query: "all" });
    expect(parseMemoryCommand("انسى القهوة")).toEqual({ kind: "forget", query: "القهوة" });
    expect(parseMemoryCommand("امسح تفضيلاتي")).toEqual({ kind: "forget", query: "all" });
  });

  it("reads back memory on request", () => {
    expect(parseMemoryCommand("شنو تعرف علي")).toEqual({ kind: "show" });
    expect(parseMemoryCommand("what do you remember about me")).toEqual({ kind: "show" });
  });

  it("resolves pending-task follow-ups", () => {
    expect(parseMemoryCommand("الغي المهمة 2")).toEqual({
      kind: "task",
      action: "cancel",
      index: 2,
      minutes: null,
    });
    expect(parseMemoryCommand("كمّلت التذكير")).toEqual({
      kind: "task",
      action: "done",
      index: null,
      minutes: null,
    });
    expect(parseMemoryCommand("أجل المهمة 1 30 دقيقة")).toEqual({
      kind: "task",
      action: "snooze",
      index: 1,
      minutes: 30,
    });
  });

  it("recognises an explicit follow-up request on a task", () => {
    expect(parseMemoryCommand("تابع المهمة 2")).toEqual({
      kind: "task",
      action: "follow",
      index: 2,
      minutes: null,
    });
    expect(parseMemoryCommand("رجعلي بالنتيجة")).toEqual({
      kind: "task",
      action: "follow",
      index: null,
      minutes: null,
    });
    expect(parseMemoryCommand("follow up on the task")).toEqual({
      kind: "task",
      action: "follow",
      index: null,
      minutes: null,
    });
    // No task context: plain conversation is never hijacked.
    expect(parseMemoryCommand("راني نتابع الأخبار")).toBeNull();
  });

  it("recognises the two deletion flows and their confirmations", () => {
    expect(parseMemoryCommand("احذف حسابي")).toEqual({ kind: "account_delete_request" });
    expect(parseMemoryCommand("أريد حذف الحساب")).toEqual({ kind: "account_delete_request" });
    expect(parseMemoryCommand("123456")).toEqual({
      kind: "account_delete_confirm",
      code: "123456",
    });
    expect(parseMemoryCommand("تراجع عن الحذف")).toEqual({ kind: "deletion_cancel" });
    expect(parseMemoryCommand("احذف سجل رسائلي")).toEqual({
      kind: "messages_delete_request",
    });
    expect(parseMemoryCommand("احذف سجل رسائلي نهائي")).toEqual({
      kind: "messages_delete_confirm",
    });
    expect(parseMemoryCommand("احذف تطبيقاتي المربوطة")).toEqual({
      kind: "unlink_apps_request",
    });
    expect(parseMemoryCommand("افصل gmail")).toEqual({ kind: "unlink_apps_request" });
  });

  it("never triggers a deletion from a voice transcript or a file", () => {
    expect(parseMemoryCommand("[تفريغ صوتي] احذف حسابي")).toBeNull();
    expect(parseMemoryCommand("[file] احذف سجل رسائلي نهائي")).toBeNull();
  });

  it("deletes every open task on an explicit plural request", () => {
    expect(parseMemoryCommand("احذفهم")).toMatchObject({
      kind: "task",
      action: "cancel",
      all: true,
    });
    expect(parseMemoryCommand("امسح كل التذكيرات")).toMatchObject({
      kind: "task",
      action: "cancel",
      all: true,
    });
  });

  it("leaves ordinary conversation alone", () => {
    expect(parseMemoryCommand("شنوة الطقس اليوم؟")).toBeNull();
    expect(parseMemoryCommand("الغي الحجز متاع الطيارة")).toBeNull();
  });
});

describe("parseMinutes", () => {
  it("understands Arabic and French units", () => {
    expect(parseMinutes("بعد 10 دقائق")).toBe(10);
    expect(parseMinutes("dans 2 heures")).toBe(120);
    expect(parseMinutes("30 min")).toBe(30);
    expect(parseMinutes("ساعة")).toBe(60);
    expect(parseMinutes("بلا وقت")).toBeNull();
  });
});
