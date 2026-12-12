/**
 * Sahbi user pages worker.
 *
 * GET  /cloud/<slug>   serves a page or a private dashboard from KV.
 * POST /cloud/_publish stores { slug, html, kind } (x-pages-secret).
 *
 * Slugs are unguessable hex ids minted server-side; the KV namespace is the
 * only storage, so no origin server has to stay online for a page to load.
 * User HTML is isolated with a sandbox CSP: it can never act as sahbi.tn.
 */

function json(value, status) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

/** Constant-time string compare for the admin secret. */
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function notFound() {
  return new Response(
    '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>Sahbi</title>' +
      '<body style="font-family:system-ui;background:#f6f1e7;color:#16120e;display:grid;place-items:center;min-height:100vh">' +
      "<main style=\"text-align:center\"><h1>Sahbi</h1><p>الصفحة ما موجوداش ولا تنحّت.</p></main></body></html>",
    { status: 404, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (!path.startsWith("/cloud/")) return new Response("Not found", { status: 404 });

    if (path === "/cloud/_publish") {
      if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
      const expected = env.PAGES_ADMIN_SECRET || "";
      const given = request.headers.get("x-pages-secret") || "";
      if (!expected || !safeEqual(given, expected)) return new Response("Unauthorized", { status: 401 });

      const body = await request.json().catch(() => null);
      const slug = typeof body?.slug === "string" ? body.slug : "";
      const html = typeof body?.html === "string" ? body.html : "";
      const redirect = typeof body?.redirect === "string" ? body.redirect : "";
      const kind = body?.kind === "dashboard" ? "dashboard" : "page";
      if (!/^[a-f0-9]{16,64}$/.test(slug)) return json({ error: "invalid_slug" }, 400);

      // Optional short lifetime (connect pages); clamped 5 min .. 7 days.
      const rawTtl = Number(body?.ttl_seconds);
      const ttl = Number.isFinite(rawTtl)
        ? Math.min(Math.max(Math.round(rawTtl), 300), 604800)
        : null;

      // Short-lived redirect (hides third-party connect URLs behind our domain).
      if (redirect) {
        if (!/^https:\/\//.test(redirect) || redirect.length > 2000) {
          return json({ error: "invalid_redirect" }, 400);
        }
        await env.SAHBI_PAGES.put(
          slug,
          JSON.stringify({ redirect, kind: "link", createdAt: new Date().toISOString() }),
          { expirationTtl: ttl ?? 900 },
        );
        return json({ ok: true, slug, kind: "link" }, 200);
      }

      if (!html || html.length > 1_500_000) return json({ error: "invalid_html" }, 400);

      await env.SAHBI_PAGES.put(
        slug,
        JSON.stringify({ html, kind, createdAt: new Date().toISOString() }),
        {
          // A saved dashboard link must not die silently after 90 days.
          expirationTtl: ttl ?? 60 * 60 * 24 * 365,
        },
      );
      return json({ ok: true, slug, kind }, 200);
    }

    // Admin deletion (account erasure): same secret as _publish.
    if (path === "/cloud/_delete") {
      if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
      const expected = env.PAGES_ADMIN_SECRET || "";
      const given = request.headers.get("x-pages-secret") || "";
      if (!expected || !safeEqual(given, expected)) {
        return new Response("Unauthorized", { status: 401 });
      }
      const body = await request.json().catch(() => null);
      const slugs = Array.isArray(body?.slugs)
        ? body.slugs
        : typeof body?.slug === "string"
          ? [body.slug]
          : [];
      const valid = slugs.filter(
        (slug) => typeof slug === "string" && /^[a-f0-9]{16,64}$/.test(slug),
      );
      await Promise.all(valid.map((slug) => env.SAHBI_PAGES.delete(slug)));
      return json({ ok: true, deleted: valid.length }, 200);
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405 });
    }
    const slug = path.slice("/cloud/".length).split("/")[0];
    if (!/^[a-f0-9]{16,64}$/.test(slug)) return notFound();

    const raw = await env.SAHBI_PAGES.get(slug);
    if (!raw) return notFound();
    let item;
    try {
      item = JSON.parse(raw);
    } catch {
      return notFound();
    }
    if (typeof item.redirect === "string") {
      return new Response(null, {
        status: 302,
        headers: {
          location: item.redirect,
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
        },
      });
    }
    return new Response(item.html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": item.kind === "dashboard" ? "no-store, private" : "public, max-age=300",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        // Opaque origin: user HTML/JS runs, but can never act as sahbi.tn.
        "content-security-policy": "sandbox allow-scripts allow-forms allow-popups allow-modals",
      },
    });
  },
};
