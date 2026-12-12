/**
 * Private per-user dashboard, rendered as one self-contained HTML page and
 * published to the user's own unguessable Cloudflare URL. Pure: all data is
 * passed in, every value is escaped, no external asset.
 */

export interface DashboardTask {
  title: string;
  status: string;
  dueAt: string | null;
}

export interface DashboardIntegration {
  provider: string;
  linkedAt: string;
}

export interface DashboardPage {
  title: string;
  url: string;
  kind: string;
  createdAt: string;
}

export interface DashboardData {
  phoneMasked: string;
  credits: number;
  plan: string;
  referralCode: string;
  preferences: string[];
  tasks: DashboardTask[];
  integrations: DashboardIntegration[];
  pages: DashboardPage[];
  /** Real Sahbi logo as a data URI (falls back to the S badge). */
  logoDataUri?: string;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function shortDate(value: string | null): string {
  if (!value) return "بلا موعد";
  return value.slice(0, 16).replace("T", " ");
}

function empty(text: string): string {
  return `<p class="empty">${escapeHtml(text)}</p>`;
}

export function buildDashboardHtml(data: DashboardData): string {
  const tasks = data.tasks
    .map(
      (task) => `<li><span class="t">${escapeHtml(task.title)}</span>
        <span class="m">${escapeHtml(task.status)} · ${escapeHtml(shortDate(task.dueAt))}</span></li>`,
    )
    .join("");
  const prefs = data.preferences.map((pref) => `<li>${escapeHtml(pref)}</li>`).join("");
  const apps = data.integrations
    .map(
      (app) =>
        `<li><span class="t">${escapeHtml(app.provider)}</span><span class="m">${escapeHtml(app.linkedAt.slice(0, 10))}</span></li>`,
    )
    .join("");
  const pages = data.pages
    .map(
      (page) =>
        `<li><a href="${escapeHtml(page.url)}" rel="noopener">${escapeHtml(page.title)}</a>
         <span class="m">${escapeHtml(page.kind)} · ${escapeHtml(page.createdAt.slice(0, 10))}</span></li>`,
    )
    .join("");

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sahbi · لوحتي</title>
<style>
  :root{--bg:#f6f1e7;--card:#fffdf7;--fg:#16120e;--green:#2f6b4f;--orange:#e8672b;--line:#16120e}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font-family:system-ui,'Segoe UI',Tahoma,sans-serif;line-height:1.6}
  main{max-width:860px;margin:0 auto;padding:28px 18px 60px}
  header{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:22px}
  .logo{width:46px;height:46px;border-radius:50%;background:var(--fg);color:var(--bg);display:grid;place-items:center;font-weight:900;font-size:20px;overflow:hidden}
  .logo img{width:100%;height:100%;object-fit:cover;display:block}
  h1{font-size:22px;margin:0}
  .badge{background:var(--green);color:#fff;border:2px solid var(--line);border-radius:999px;padding:2px 10px;font-size:11px;font-weight:800}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-bottom:14px}
  .card{background:var(--card);border:3px solid var(--line);border-radius:18px;padding:14px 16px;box-shadow:4px 4px 0 0 var(--line)}
  .card h2{font-size:12px;text-transform:uppercase;letter-spacing:.08em;opacity:.55;margin:0 0 6px}
  .card .value{font-size:24px;font-weight:900}
  .card .sub{font-size:12px;opacity:.65}
  section{margin-top:18px}
  section h2{font-size:16px;margin:0 0 8px}
  ul{list-style:none;margin:0;padding:0}
  li{display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px dashed rgba(22,18,14,.25);font-size:14px}
  li:last-child{border-bottom:0}
  .t{font-weight:700}
  .m{opacity:.6;font-size:12px;white-space:nowrap}
  .empty{font-size:13px;opacity:.6;margin:4px 0}
  a{color:var(--green);font-weight:700}
  footer{margin-top:26px;font-size:11px;opacity:.55;text-align:center}
  footer .legal{margin-top:8px;font-size:10px;letter-spacing:.08em}
  footer .legal a{color:inherit;font-weight:800}
</style>
</head>
<body>
<main>
  <header>
    <span class="logo">${
      data.logoDataUri
        ? `<img src="${escapeHtml(data.logoDataUri)}" alt="Sahbi">`
        : "S"
    }</span>
    <h1>Sahbi · لوحتي</h1>
    <span class="badge">رابط خاص بيك</span>
  </header>

  <div class="grid">
    <div class="card"><h2>الرصيد</h2><div class="value">${data.credits}</div><div class="sub">credits</div></div>
    <div class="card"><h2>الخطة</h2><div class="value">${escapeHtml(data.plan)}</div><div class="sub">${escapeHtml(data.phoneMasked)}</div></div>
    <div class="card"><h2>كود الإحالة</h2><div class="value" style="font-size:18px">${escapeHtml(data.referralCode)}</div><div class="sub">شارك كودك</div></div>
  </div>

  <section class="card">
    <h2>تفضيلاتي</h2>
    ${prefs ? `<ul>${prefs}</ul>` : empty("ما عنديش تفضيلات محفوظة توة.")}
  </section>

  <section class="card">
    <h2>المهام</h2>
    ${tasks ? `<ul>${tasks}</ul>` : empty("ما فمّاش مهام مسجلة.")}
  </section>

  <section class="card">
    <h2>التطبيقات المرتبطة</h2>
    ${apps ? `<ul>${apps}</ul>` : empty("ما فمّاش تطبيقات مرتبطة.")}
  </section>

  <section class="card">
    <h2>مشاريعي وصفحاتي</h2>
    ${pages ? `<ul>${pages}</ul>` : empty("ما زلت ما نشرتش حتى صفحة.")}
  </section>

  <footer>
    آخر تحديث: ${escapeHtml(new Date().toISOString().slice(0, 16).replace("T", " "))} · كل قيمة هنا تخصك أنت وحدك
    <div class="legal">FX, lab. · <a href="https://sahbi.tn/privacy">الخصوصية</a> · <a href="https://sahbi.tn/terms">الشروط</a> · <a href="https://sahbi.tn">Sahbi.tn</a></div>
  </footer>
</main>
</body>
</html>`;
}
