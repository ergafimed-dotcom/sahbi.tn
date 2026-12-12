import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { parseFileReferences, resolveAgentFiles } from "../agent-files";

const dirs: string[] = [];

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "sahbi-agent-files-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("parseFileReferences", () => {
  it("finds supported file names once, in any order", () => {
    const refs = parseFileReferences(
      "هاك robot-background.png و robot-background.svg، وحتى facture.pdf. و robot-background.png مرة أخرى",
    );
    expect(refs).toEqual(["robot-background.png", "robot-background.svg", "facture.pdf"]);
  });

  it("ignores ordinary words and unsupported extensions", () => {
    expect(parseFileReferences("سلام، هذا ملف exe و script.sh بلا فايدة")).toEqual([]);
  });
});

describe("resolveAgentFiles", () => {
  it("reads a fresh file from the shared root", async () => {
    const root = await tempRoot();
    await writeFile(join(root, "design.png"), Buffer.from([1, 2, 3]));
    const files = await resolveAgentFiles({
      refs: ["design.png"],
      root,
      since: Date.now() - 60_000,
    });
    expect(files).toHaveLength(1);
    expect(files[0]?.filename).toBe("design.png");
    expect(files[0]?.mimeType).toBe("image/png");
    expect(files[0]?.isImage).toBe(true);
  });

  it("finds the fresh generated copy nested under a uuid folder", async () => {
    const root = await tempRoot();
    const nested = join(root, "Transfers", "generated", "abc-123");
    await mkdir(nested, { recursive: true });
    await writeFile(join(nested, "robot.svg"), "<svg/>");
    const files = await resolveAgentFiles({
      refs: ["robot.svg"],
      root,
      since: Date.now() - 60_000,
    });
    expect(files).toHaveLength(1);
    expect(files[0]?.mimeType).toBe("image/svg+xml");
    expect(files[0]?.isImage).toBe(false);
  });

  it("refuses files older than this turn and path traversal", async () => {
    const parent = await tempRoot();
    const root = join(parent, "Shared");
    await mkdir(root, { recursive: true });
    const old = join(root, "old.png");
    await writeFile(old, Buffer.from([1]));
    const past = new Date(Date.now() - 3_600_000);
    const { utimes } = await import("node:fs/promises");
    await utimes(old, past, past);

    const stale = await resolveAgentFiles({
      refs: ["old.png"],
      root,
      since: Date.now() - 60_000,
    });
    expect(stale).toEqual([]);

    await writeFile(join(parent, "secret.png"), Buffer.from([9]));
    const escaped = await resolveAgentFiles({
      refs: ["../secret.png"],
      root,
      since: Date.now() - 60_000,
    });
    expect(escaped).toEqual([]);
  });

  it("caps the number and the size", async () => {
    const root = await tempRoot();
    for (const name of ["a.png", "b.png", "c.png", "d.png"]) {
      await writeFile(join(root, name), Buffer.from([1]));
    }
    const capped = await resolveAgentFiles({
      refs: ["a.png", "b.png", "c.png", "d.png"],
      root,
      since: Date.now() - 60_000,
      maxFiles: 2,
    });
    expect(capped).toHaveLength(2);

    const tooBig = await resolveAgentFiles({
      refs: ["a.png"],
      root,
      since: Date.now() - 60_000,
      maxBytes: 0,
    });
    expect(tooBig).toEqual([]);
  });
});
