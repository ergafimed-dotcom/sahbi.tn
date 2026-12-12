import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  clearPendingIntegration,
  loadPendingIntegration,
  PENDING_TTL_MS,
  savePendingIntegration,
} from "../pending";

const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "sahbi-pending-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("pending integration marker", () => {
  it("remembers the provider sent to one phone and clears it", async () => {
    const dir = await tempDir();
    await savePendingIntegration("+21620000000", "canva", dir);
    const loaded = await loadPendingIntegration("+21620000000", dir);
    expect(loaded?.provider).toBe("canva");
    await clearPendingIntegration("+21620000000", dir);
    expect(await loadPendingIntegration("+21620000000", dir)).toBeNull();
  });

  it("isolates phones from each other", async () => {
    const dir = await tempDir();
    await savePendingIntegration("+21620000001", "gmail", dir);
    expect(await loadPendingIntegration("+21620000002", dir)).toBeNull();
    expect((await loadPendingIntegration("+21620000001", dir))?.provider).toBe("gmail");
  });

  it("treats an old marker as stale", async () => {
    const dir = await tempDir();
    await savePendingIntegration("+21620000003", "github", dir);
    const later = Date.now() + PENDING_TTL_MS + 1_000;
    expect(await loadPendingIntegration("+21620000003", dir, later)).toBeNull();
  });
});
