import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { resolveAttachment } from "../attachments";

const dirs: string[] = [];

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "sahbi-attachments-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("resolveAttachment", () => {
  it("picks the newest fresh image and ignores zero-byte placeholders", async () => {
    const root = await tempRoot();
    await writeFile(join(root, "old.jpg"), Buffer.from([1]));
    await writeFile(join(root, "new.png"), Buffer.from([2, 3]));
    await writeFile(join(root, "new.png.src"), Buffer.alloc(0));
    const past = new Date(Date.now() - 3_600_000);
    await utimes(join(root, "old.jpg"), past, past);

    const found = await resolveAttachment({ roots: [root] });
    expect(found?.path.endsWith("new.png")).toBe(true);
    expect(found?.mimeType).toBe("image/png");
    expect(found?.bytes).toEqual(new Uint8Array([2, 3]));
  });

  it("matches an explicit attachment reference", async () => {
    const root = await tempRoot();
    await writeFile(join(root, "a18b5d50.jpg"), Buffer.from([7]));
    await writeFile(join(root, "other.png"), Buffer.from([8]));
    const found = await resolveAttachment({ filename: "a18b5d50", roots: [root] });
    expect(found?.path.endsWith("a18b5d50.jpg")).toBe(true);
  });

  it("never leaves the allowed roots", async () => {
    const root = await tempRoot();
    const outside = join(root, "..", "secret.png");
    await writeFile(outside, Buffer.from([9]));
    const found = await resolveAttachment({ filename: "../secret.png", roots: [root] });
    expect(found).toBeNull();
  });

  it("ignores stale images without a name and unsupported files", async () => {
    const root = await tempRoot();
    await writeFile(join(root, "stale.png"), Buffer.from([1]));
    await writeFile(join(root, "notes.txt"), "hello");
    const past = new Date(Date.now() - 3_600_000);
    await utimes(join(root, "stale.png"), past, past);
    expect(await resolveAttachment({ roots: [root] })).toBeNull();
  });
});
