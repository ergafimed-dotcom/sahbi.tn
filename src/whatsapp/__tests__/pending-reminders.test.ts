import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  clearPendingReminder,
  loadPendingReminder,
  PENDING_REMINDER_TTL_MS,
  savePendingReminder,
} from "../pending-reminders";

const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "sahbi-pending-reminder-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("pending reminder offer", () => {
  it("stores and clears an offer per phone", async () => {
    const dir = await tempDir();
    await savePendingReminder(
      "+21620000000",
      { title: "فاتورة الماء", dueAt: "2026-12-18T09:00:00.000Z" },
      dir,
    );
    const loaded = await loadPendingReminder("+21620000000", dir);
    expect(loaded?.title).toBe("فاتورة الماء");
    expect(loaded?.dueAt).toBe("2026-12-18T09:00:00.000Z");
    await clearPendingReminder("+21620000000", dir);
    expect(await loadPendingReminder("+21620000000", dir)).toBeNull();
  });

  it("isolates phones and expires old offers", async () => {
    const dir = await tempDir();
    await savePendingReminder("+21620000001", { title: "A", dueAt: "2026-12-18T09:00:00.000Z" }, dir);
    expect(await loadPendingReminder("+21620000002", dir)).toBeNull();
    const later = Date.now() + PENDING_REMINDER_TTL_MS + 1_000;
    expect(await loadPendingReminder("+21620000001", dir, later)).toBeNull();
  });
});
