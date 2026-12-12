import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { resolveOpenBotConnection } from "@/lib/openbot/config";

describe("resolveOpenBotConnection", () => {
  it("prefers the live automation files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "openbot-"));
    await writeFile(join(dir, "url"), "http://127.0.0.1:1234\n");
    await writeFile(join(dir, "token"), "local-token\n");

    await expect(
      resolveOpenBotConnection({ url: "http://stale", token: "stale", appDataDir: dir }),
    ).resolves.toEqual({ baseUrl: "http://127.0.0.1:1234", token: "local-token" });
  });

  it("falls back to the environment when no files exist", async () => {
    await expect(
      resolveOpenBotConnection({
        url: "http://env:9999",
        token: "env-token",
        appDataDir: join(tmpdir(), "does-not-exist-openbot"),
      }),
    ).resolves.toEqual({ baseUrl: "http://env:9999", token: "env-token" });
  });

  it("returns null without files or env", async () => {
    await expect(
      resolveOpenBotConnection({
        appDataDir: join(tmpdir(), "does-not-exist-openbot"),
      }),
    ).resolves.toBeNull();
  });
});
