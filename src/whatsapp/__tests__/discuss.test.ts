import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  appendDiscussTurn,
  compactDiscussFile,
  discussFileFor,
  loadDiscussTail,
  parseDiscussHistory,
} from "@/whatsapp/discuss";

describe("per-phone discuss memory", () => {
  it("writes one file per phone and parses its history back", async () => {
    const base = await mkdtemp(join(tmpdir(), "sahbi-discuss-"));
    await appendDiscussTurn("+216 28 267 799", "user", "Ahla", base);
    await appendDiscussTurn("+21628267799", "assistant", "Ahla bik !", base);

    const tail = await loadDiscussTail("+21628267799", base);
    expect(tail).toContain("# Discussion");
    expect(tail).toContain("user: Ahla");
    expect(tail).toContain("assistant: Ahla bik !");

    const history = parseDiscussHistory(tail);
    expect(history).toEqual([
      { role: "user", text: "Ahla" },
      { role: "model", text: "Ahla bik !" },
    ]);

    const raw = await readFile(discussFileFor("+21628267799", base), "utf8");
    expect(raw).toContain("user: Ahla");
  });

  it("compacts long files keeping the latest turns and a summary", async () => {
    const base = await mkdtemp(join(tmpdir(), "sahbi-discuss-"));
    for (let i = 1; i <= 70; i += 1) {
      await appendDiscussTurn("+21628267799", i % 2 === 0 ? "assistant" : "user", `message ${i}`, base);
    }

    expect(await compactDiscussFile("+21628267799", base)).toBe(true);
    const tail = await loadDiscussTail("+21628267799", base, 100_000);
    expect(tail).toContain("ملخص المحادثة");
    expect(tail).toContain("message 1");
    expect(tail).toContain("message 70");
    expect(parseDiscussHistory(tail).length).toBeLessThanOrEqual(20);

    // Already compact now: a second pass is a no-op.
    expect(await compactDiscussFile("+21628267799", base)).toBe(false);
  });

  it("returns an empty tail for an unknown phone", async () => {
    const base = await mkdtemp(join(tmpdir(), "sahbi-discuss-"));
    expect(await loadDiscussTail("+21600000000", base)).toBe("");
    expect(parseDiscussHistory("")).toEqual([]);
  });
});
