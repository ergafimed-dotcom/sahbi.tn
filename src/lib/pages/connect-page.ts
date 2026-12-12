/**
 * Branded app-connection page sent to the user on agent.sahbi.tn.
 * The third-party connect URL is only the button target: it is never shown
 * as text. Pure renderer, unit-tested.
 */

import { escapeHtml } from "./dashboard";

interface ProviderInfo {
  name: string;
  initial: string;
  access: string[];
}

const PROVIDERS: Record<string, ProviderInfo> = {
  gmail: {
    name: "Gmail",
    initial: "G",
    access: ["يقرا رسائلك", "يكتب ويبعث رسائل كي تطلب ذلك"],
  },
  github: {
    name: "GitHub",
    initial: "GH",
    access: ["يقرا مستودعاتك", "يعمل تغييرات كي تطلب ذلك"],
  },
  outlook: {
    name: "Outlook",
    initial: "O",
    access: ["يقرا بريدك وتقويمك", "يكتب كي تطلب ذلك"],
  },
  notion: {
    name: "Notion",
    initial: "N",
    access: ["يقرا صفحاتك", "يكتب فيها كي تطلب ذلك"],
  },
  canva: {
    name: "Canva",
    initial: "C",
    access: ["يقرا تصاميمك", "يصنع تصاميم جديدة كي تطلب ذلك"],
  },
  slack: {
    name: "Slack",
    initial: "S",
    access: ["يقرا قنواتك", "يبعث رسائل كي تطلب ذلك"],
  },
  google_calendar: {
    name: "Google Calendar",
    initial: "GC",
    access: ["يقرا مواعيدك", "يضيف مواعيد كي تطلب ذلك"],
  },
  google_drive: {
    name: "Google Drive",
    initial: "GD",
    access: ["يقرا ملفاتك", "يصنع ملفات كي تطلب ذلك"],
  },
};

const FALLBACK: ProviderInfo = {
  name: "التطبيق",
  initial: "A",
  access: ["يقرا بياناتك الضرورية", "يعمل كي تطلب ذلك"],
};

/** Real Gmail envelope mark (the example the owner asked for). */
const GMAIL_ICON = `<svg viewBox="0 0 48 48" width="36" height="36" role="img" aria-label="Gmail">
  <path fill="#4285F4" d="M6 10h6v28H6z"/>
  <path fill="#34A853" d="M36 10h6v28h-6z"/>
  <path fill="#FBBC04" d="M6 10l18 14 18-14v8L24 32 6 18z"/>
  <path fill="#EA4335" d="M6 10l18 14L42 10v-2a2 2 0 0 0-3.2-1.6L24 17 9.2 6.4A2 2 0 0 0 6 8z"/>
  <path fill="#C5221F" d="M12 10v28h6V18l6 5 6-5v20h6V10L24 20z"/>
</svg>`;

const PROVIDER_COLORS: Record<string, string> = {
  github: "#16120e",
  slack: "#611f69",
  notion: "#16120e",
  canva: "#00c4cc",
  google_calendar: "#1a73e8",
  google_drive: "#1a73e8",
  outlook: "#0078d4",
};

function providerBadge(provider: string, info: ProviderInfo): string {
  if (provider === "gmail") return GMAIL_ICON;
  const color = PROVIDER_COLORS[provider] ?? "#e8672b";
  return `<span style="color:${color};font-weight:900;font-size:20px">${escapeHtml(info.initial)}</span>`;
}

export function buildConnectPageHtml(input: {
  provider: string;
  connectUrl: string;
  logoDataUri?: string;
}): string {
  const info = Object.hasOwn(PROVIDERS, input.provider)
    ? PROVIDERS[input.provider]!
    : FALLBACK;
  // Only a real https target may become a link (never javascript: & co).
  const safeUrl = /^https:\/\//i.test(input.connectUrl) ? input.connectUrl : "#";
  const bullets = [...info.access, "الصلاحيات اللي توافق عليها في صفحة المزود", "تنجم تفصل الحساب وقت ما تحب"]
    .map((line) => `<li>${escapeHtml(line)}</li>`)
    .join("");

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ربط ${escapeHtml(info.name)} · Sahbi</title>
<style>
  :root{--bg:#f6f1e7;--card:#fffdf7;--fg:#16120e;--green:#2f6b4f;--orange:#e8672b;--line:#16120e}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font-family:system-ui,'Segoe UI',Tahoma,sans-serif;line-height:1.8}
  main{max-width:440px;margin:0 auto;padding:34px 20px 50px;text-align:center}
  .brand{display:flex;align-items:center;justify-content:center;gap:10px;font-weight:900;font-size:20px}
  .brand .logo{width:40px;height:40px;border-radius:50%;overflow:hidden;background:var(--fg);color:var(--bg);display:grid;place-items:center;font-size:18px}
  .brand .logo img{width:100%;height:100%;object-fit:cover;display:block}
  .pair{display:flex;align-items:center;justify-content:center;gap:12px;margin:26px 0 8px}
  .app{width:64px;height:64px;border-radius:18px;border:3px solid var(--line);display:grid;place-items:center;font-weight:900;font-size:22px;background:#fff;box-shadow:3px 3px 0 0 var(--line);overflow:hidden}
  .app.sahbi{background:var(--orange);color:#fff;border-radius:50%}
  .app.sahbi img{width:100%;height:100%;object-fit:cover;display:block}
  .dots{font-weight:900;opacity:.45;letter-spacing:.1em}
  h1{font-size:24px;margin:10px 0 4px}
  .sub{font-size:14px;opacity:.7;margin:0 auto;max-width:330px}
  .card{margin-top:20px;background:var(--card);border:3px solid var(--line);border-radius:20px;padding:18px 18px 16px;box-shadow:5px 5px 0 0 var(--line);text-align:right}
  ul{list-style:none;margin:0;padding:0}
  li{padding:9px 0;border-bottom:1px dashed rgba(22,18,14,.25);font-size:14px}
  li:last-child{border-bottom:0}
  li::before{content:"✓";color:var(--green);font-weight:900;margin-left:8px}
  .lock{font-size:12px;opacity:.6;text-align:center;margin:10px 0 14px}
  .cta{display:block;text-align:center;background:var(--green);color:#fff;text-decoration:none;font-weight:900;font-size:15px;padding:13px 18px;border:3px solid var(--line);border-radius:999px;box-shadow:4px 4px 0 0 var(--line);transition:transform .15s ease}
  .cta:hover{transform:translateY(-2px)}
  .hint{font-size:11px;opacity:.55;text-align:center;margin:14px 0 0}
  footer{margin-top:26px;font-size:10px;letter-spacing:.08em;opacity:.55}
  footer a{color:inherit;font-weight:800}
</style>
</head>
<body>
<main>
  <div class="brand">
    <span class="logo">${input.logoDataUri ? `<img src="${escapeHtml(input.logoDataUri)}" alt="Sahbi">` : "S"}</span>
    Sahbi
  </div>
  <div class="pair">
    <span class="app">${providerBadge(input.provider, info)}</span>
    <span class="dots">···</span>
    <span class="app sahbi">${input.logoDataUri ? `<img src="${escapeHtml(input.logoDataUri)}" alt="Sahbi">` : "S"}</span>
  </div>
  <h1>ربط ${escapeHtml(info.name)}</h1>
  <p class="sub">باش ينجم صاحبي يعاونك في ${escapeHtml(info.name)} كي تطلب منه، بلا ما تعطيه كلمة السر متاعك.</p>

  <section class="card">
    <ul>${bullets}</ul>
    <p class="lock">🔒 صاحبي يقرا فقط اللي تسمح بيه، وتنجم تفصل الحساب وقت ما تحب.</p>
    <a class="cta" href="${escapeHtml(safeUrl)}">المتابعة باستخدام ${escapeHtml(info.name)}</a>
    <p class="hint">يتحل في متصفح هاتفك مباشرة. الرابط صالح لدقائق قليلة، وإذا انتهت صلاحيته اطلب رابط جديد من صاحبي.</p>
  </section>

  <footer>FX, lab. · <a href="https://sahbi.tn/privacy">الخصوصية</a> · <a href="https://sahbi.tn/terms">الشروط</a> · <a href="https://sahbi.tn">Sahbi.tn</a></footer>
</main>
</body>
</html>`;
}
