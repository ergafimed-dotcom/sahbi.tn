import { describe, expect, it, vi } from "vitest";

import {
  dashboardSlug,
  deletePublishedPages,
  publishPage,
  publishRedirect,
} from "../publisher";

function okFetch() {
  return vi.fn(
    async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
  ) as unknown as typeof fetch;
}

describe("publishPage", () => {
  it("posts the page to the worker and returns its URL", async () => {
    const fetchImpl = okFetch();
    const out = await publishPage({
      html: "<!doctype html><html></html>",
      kind: "page",
      baseUrl: "https://sahbi.tn/cloud/",
      secret: "s3cret",
      fetchImpl,
    });

    expect(out.url).toMatch(/^https:\/\/sahbi\.tn\/cloud\/[a-f0-9]{32}$/);
    const call = (fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]!;
    const [url, init] = call;
    expect(String(url)).toBe("https://sahbi.tn/cloud/_publish");
    expect((init as RequestInit).headers).toMatchObject({ "x-pages-secret": "s3cret" });
    const body = JSON.parse(String((init as RequestInit).body)) as {
      kind: string;
      html: string;
    };
    expect(body.kind).toBe("page");
    expect(body.html).toContain("<html>");
  });

  it("retries on the fallback host when the first publish fails", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(String(url));
      return urls.length === 1
        ? new Response("busy", { status: 503 })
        : new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;

    const out = await publishPage({
      html: "<html></html>",
      kind: "page",
      baseUrl: "https://agent.sahbi.tn/cloud",
      fallbackBaseUrl: "https://my.sahbi.tn/cloud",
      secret: "s",
      fetchImpl,
    });

    expect(out.url.startsWith("https://my.sahbi.tn/cloud/")).toBe(true);
    expect(urls.slice(0, 2)).toEqual([
      "https://agent.sahbi.tn/cloud/_publish",
      "https://my.sahbi.tn/cloud/_publish",
    ]);
    // The returned URL was then really read back.
    expect(urls[2]).toBe(out.url);
  });

  it("retries a fresh page that is not visible yet, then returns it", async () => {
    const reads: number[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      if (String(url).endsWith("/_publish")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      reads.push(1);
      return new Response("nope", { status: reads.length === 1 ? 404 : 200 });
    }) as unknown as typeof fetch;
    const sleeps: number[] = [];

    const out = await publishPage({
      html: "<html></html>",
      kind: "page",
      baseUrl: "https://my.sahbi.tn/cloud",
      secret: "s",
      fetchImpl,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(out.url.startsWith("https://my.sahbi.tn/cloud/")).toBe(true);
    expect(reads).toHaveLength(2);
    expect(sleeps).toEqual([800]);
  });

  it("never returns a URL that does not answer (403/522 instead of a dead link)", async () => {
    const fetchImpl = vi.fn(async (url: string) =>
      String(url).endsWith("/_publish")
        ? new Response(JSON.stringify({ ok: true }), { status: 200 })
        : new Response("error code: 522", { status: 522 }),
    ) as unknown as typeof fetch;

    await expect(
      publishPage({
        html: "<html></html>",
        kind: "page",
        baseUrl: "https://my.sahbi.tn/cloud",
        secret: "s",
        fetchImpl,
        sleep: async () => {},
      }),
    ).rejects.toThrow(/not reachable \(522\)/);
  });

  it("can skip the verification explicitly (queue-only paths)", async () => {
    const fetchImpl = okFetch();
    await publishPage({
      html: "<html></html>",
      kind: "page",
      baseUrl: "https://my.sahbi.tn/cloud",
      secret: "s",
      fetchImpl,
      verify: false,
    });
    expect((fetchImpl as unknown as { mock: { calls: unknown[] } }).mock.calls).toHaveLength(1);
  });

  it("overwrites an existing page slug in place: an edit keeps the same URL", async () => {
    const fetchImpl = okFetch();
    const slug = "b".repeat(32);

    const out = await publishPage({
      html: "<!doctype html><html>v2</html>",
      kind: "page",
      slug,
      baseUrl: "https://my.sahbi.tn/cloud",
      secret: "s",
      fetchImpl,
      verify: false,
    });

    expect(out.url).toBe(`https://my.sahbi.tn/cloud/${slug}`);
    const call = (fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]!;
    expect(String(call[0])).toBe("https://my.sahbi.tn/cloud/_publish");
    expect((JSON.parse(String((call[1] as RequestInit).body)) as { slug: string }).slug).toBe(slug);
  });

  it("reuses an explicit dashboard slug", async () => {
    const out = await publishPage({
      html: "<html></html>",
      kind: "dashboard",
      slug: "a".repeat(48),
      baseUrl: "https://sahbi.tn/cloud",
      secret: "s",
      fetchImpl: okFetch(),
    });
    expect(out.url).toBe(`https://sahbi.tn/cloud/${"a".repeat(48)}`);
  });

  it("fails loudly when the worker rejects the publish", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("nope", { status: 401 }),
    ) as unknown as typeof fetch;
    await expect(
      publishPage({
        html: "<html></html>",
        kind: "page",
        baseUrl: "https://sahbi.tn/cloud",
        secret: "bad",
        fetchImpl,
      }),
    ).rejects.toThrow(/401/);
  });

  it("requires the admin secret", async () => {
    await expect(
      publishPage({
        html: "<html></html>",
        kind: "page",
        baseUrl: "https://sahbi.tn/cloud",
        secret: "",
        fetchImpl: okFetch(),
      }),
    ).rejects.toThrow(/ADMIN_SECRET/);
  });
});

describe("publish time budget and failure detail", () => {
  it("aborts a hanging publish instead of eating the route's whole budget", async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("The operation was aborted.", "AbortError")),
          );
        }),
    ) as unknown as typeof fetch;

    await expect(
      publishPage({
        html: "<html></html>",
        kind: "page",
        baseUrl: "https://my.sahbi.tn/cloud",
        secret: "s",
        fetchImpl,
        timeoutMs: 40,
      }),
    ).rejects.toThrow(/^Publish timed out after \d+ms\.$/);
  });

  it("reports operation, duration, status and cf-ray on a blocked publish", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response("<!DOCTYPE html><title>Just a moment...</title>", {
          status: 403,
          headers: { "cf-ray": "a6af49bf597e7c9e-DFW" },
        }),
    ) as unknown as typeof fetch;

    await expect(
      publishPage({
        html: "<html></html>",
        kind: "page",
        baseUrl: "https://my.sahbi.tn/cloud",
        secret: "s",
        fetchImpl,
      }),
    ).rejects.toThrow(
      /Publish failed after \d+ms \(403, cf-ray a6af49bf597e7c9e-DFW\): <!DOCTYPE html>/,
    );
  });

  it("keeps the same detail when a delete is blocked", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("blocked", { status: 403, headers: { "cf-ray": "ray-1" } }),
    ) as unknown as typeof fetch;

    await expect(
      deletePublishedPages(["a".repeat(32)], {
        baseUrl: "https://my.sahbi.tn/cloud",
        secret: "s",
        fetchImpl,
      }),
    ).rejects.toThrow(/Delete failed after \d+ms \(403, cf-ray ray-1\): blocked/);
  });
});

describe("slug separation", () => {
  it("never shares a prefix with the private dashboard link", async () => {
    const out = await publishPage({
      html: "<html></html>",
      kind: "page",
      accountCode: "CONNECT:abc123",
      baseUrl: "https://my.sahbi.tn/cloud",
      secret: "s",
      fetchImpl: okFetch(),
    });
    const dashboard = dashboardSlug("CONNECT:abc123", "s");
    expect(out.slug.slice(0, 40)).not.toBe(dashboard.slice(0, 40));
  });
});

describe("deletePublishedPages", () => {
  it("deletes only valid slugs through the admin endpoint", async () => {
    const fetchImpl = okFetch();
    const count = await deletePublishedPages(["a".repeat(32), "not-a-slug"], {
      baseUrl: "https://my.sahbi.tn/cloud",
      secret: "s",
      fetchImpl,
    });
    expect(count).toBe(1);
    const call = (fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]!;
    expect(String(call[0])).toBe("https://my.sahbi.tn/cloud/_delete");
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({
      slugs: ["a".repeat(32)],
    });
  });
});

describe("publishRedirect", () => {
  it("hides a third-party URL behind our domain", async () => {
    const fetchImpl = okFetch();
    const out = await publishRedirect({
      targetUrl: "https://connect.composio.dev/link/ln_1",
      baseUrl: "https://sahbi.tn/cloud",
      secret: "s",
      fetchImpl,
    });
    expect(out.url).toMatch(/^https:\/\/sahbi\.tn\/cloud\/[a-f0-9]{32}$/);
    const call = (fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]!;
    const body = JSON.parse(String((call[1] as RequestInit).body)) as {
      redirect: string;
      html?: string;
    };
    expect(body.redirect).toBe("https://connect.composio.dev/link/ln_1");
    expect(body.html).toBeUndefined();
  });
});

describe("dashboardSlug", () => {
  it("is stable per user, unguessable, and different across users", () => {
    const a = dashboardSlug("user-a", "secret");
    expect(a).toBe(dashboardSlug("user-a", "secret"));
    expect(a).toMatch(/^[a-f0-9]{48}$/);
    expect(a).not.toBe(dashboardSlug("user-b", "secret"));
    expect(a).not.toBe(dashboardSlug("user-a", "other-secret"));
  });
});
