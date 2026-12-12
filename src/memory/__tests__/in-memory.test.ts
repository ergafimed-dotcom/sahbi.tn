import { describe, expect, it } from "vitest";

import { createInMemoryMemoryService } from "../in-memory";

async function setup() {
  const memory = createInMemoryMemoryService();
  const userA = await memory.accounts.getOrCreateByPhone("+21650000001");
  const userB = await memory.accounts.getOrCreateByPhone("+21650000002");
  return { memory, userA, userB };
}

describe("in-memory memory service", () => {
  it("creates accounts once per phone and updates the plan", async () => {
    const { memory, userA } = await setup();
    const again = await memory.accounts.getOrCreateByPhone("+21650000001");
    expect(again.id).toBe(userA.id);
    expect(await memory.accounts.getById(userA.id)).toEqual(userA);

    const upgraded = await memory.accounts.setPlan(userA.id, "pro");
    expect(upgraded?.plan).toBe("pro");
    expect((await memory.accounts.getById(userA.id))?.plan).toBe("pro");
    expect(await memory.accounts.setPlan("missing", "pro")).toBeNull();
  });

  it("stores conversation turns per user and returns the recent window chronologically", async () => {
    const { memory, userA, userB } = await setup();
    for (const content of ["one", "two", "three"]) {
      await memory.conversation.append({
        user_id: userA.id,
        role: "user",
        content,
        trace_id: "t1",
      });
    }
    await memory.conversation.append({
      user_id: userB.id,
      role: "user",
      content: "other user",
      trace_id: "t2",
    });

    const recent = await memory.conversation.recent(userA.id, 2);
    expect(recent.map((turn) => turn.content)).toEqual(["two", "three"]);
    expect(await memory.conversation.recent(userA.id, 0)).toEqual([]);
    expect(await memory.conversation.clear(userA.id)).toBe(3);
    expect(await memory.conversation.recent(userA.id, 5)).toEqual([]);
    expect(await memory.conversation.recent(userB.id, 5)).toHaveLength(1);
  });

  it("does CRUD on people with per-user isolation", async () => {
    const { memory, userA, userB } = await setup();
    const person = await memory.people.upsert({
      user_id: userA.id,
      display_name: "Sami",
      preferences: ["WhatsApp"],
      notes: ["client"],
      last_interaction_at: null,
      open_items: [],
    });
    expect(person.id).toBeTruthy();
    expect(person.created_at).toBe(person.updated_at);

    const updated = await memory.people.upsert({
      ...person,
      id: person.id,
      display_name: "Sami Ben Ali",
      role: "client",
    });
    expect(updated.id).toBe(person.id);
    expect(updated.display_name).toBe("Sami Ben Ali");
    expect(updated.role).toBe("client");

    expect(await memory.people.get(userB.id, person.id)).toBeNull();
    expect(await memory.people.remove(userB.id, person.id)).toBe(false);
    // Another user can never steal an existing person id.
    await expect(
      memory.people.upsert({ ...person, user_id: userB.id, display_name: "Stolen" }),
    ).rejects.toMatchObject({ code: "DB_ERROR" });
    expect(await memory.people.get(userA.id, person.id)).not.toBeNull();

    expect((await memory.people.list(userA.id, "sami")).map((p) => p.id)).toEqual([
      person.id,
    ]);
    expect(await memory.people.list(userA.id, "inconnu")).toEqual([]);
    expect(await memory.people.remove(userA.id, person.id)).toBe(true);
    expect(await memory.people.get(userA.id, person.id)).toBeNull();
  });

  it("does CRUD and filtering on commitments with per-user isolation", async () => {
    const { memory, userA, userB } = await setup();
    const first = await memory.commitments.create({
      user_id: userA.id,
      title: "Rappeler Sami",
      direction: "i_owe",
      due_at: "2026-06-01T09:00:00.000Z",
      source_context: "message",
    });
    const second = await memory.commitments.create({
      user_id: userA.id,
      title: "Attendre la facture",
      direction: "waiting_on_them",
      source_context: "message",
    });
    expect(first.status).toBe("open");
    expect(first.snoozed_until).toBeNull();

    expect(await memory.commitments.get(userB.id, first.id)).toBeNull();
    expect(await memory.commitments.update(userB.id, first.id, { title: "stolen" })).toBeNull();

    const completed = await memory.commitments.update(userA.id, first.id, {
      status: "completed",
    });
    expect(completed?.status).toBe("completed");

    expect((await memory.commitments.list(userA.id, { status: "open" })).map((c) => c.id)).toEqual([
      second.id,
    ]);
    expect(
      (await memory.commitments.list(userA.id, { dueBefore: "2026-06-02T00:00:00.000Z" })).map(
        (c) => c.id,
      ),
    ).toEqual([first.id]);
    // dueBefore excludes rows without a due date, like SQL NULL <= x.
    expect(
      (await memory.commitments.list(userA.id, { dueBefore: "2030-01-01T00:00:00.000Z" })).map(
        (c) => c.id,
      ),
    ).toEqual([first.id]);

    expect(await memory.commitments.remove(userA.id, second.id)).toBe(true);
    expect(await memory.commitments.get(userA.id, second.id)).toBeNull();
  });

  it("does preferences per user", async () => {
    const { memory, userA, userB } = await setup();
    await memory.preferences.set(userA.id, "quiet_hours", "22:00-07:00");
    await memory.preferences.set(userA.id, "tone", "derja");
    expect((await memory.preferences.list(userA.id)).map((p) => p.key)).toEqual([
      "quiet_hours",
      "tone",
    ]);
    expect(await memory.preferences.get(userB.id, "quiet_hours")).toBeNull();
    expect(await memory.preferences.remove(userB.id, "quiet_hours")).toBe(false);
    expect(await memory.preferences.remove(userA.id, "tone")).toBe(true);
    expect(await memory.preferences.get(userA.id, "tone")).toBeNull();
  });

  it("returns deep clones so callers cannot mutate stored state", async () => {
    const { memory, userA } = await setup();
    const person = await memory.people.upsert({
      user_id: userA.id,
      display_name: "Sami",
      preferences: ["WhatsApp"],
      notes: [],
      last_interaction_at: null,
      open_items: ["facture"],
    });
    person.display_name = "Hacked";
    person.open_items.push("hacked");

    const stored = await memory.people.get(userA.id, person.id);
    expect(stored?.display_name).toBe("Sami");
    expect(stored?.open_items).toEqual(["facture"]);

    const commitment = await memory.commitments.create({
      user_id: userA.id,
      title: "Original",
      direction: "reminder",
      source_context: "test",
    });
    commitment.title = "Hacked";
    expect((await memory.commitments.get(userA.id, commitment.id))?.title).toBe("Original");
  });
});
