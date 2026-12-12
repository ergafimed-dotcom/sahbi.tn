/**
 * Long answers and code never go through WhatsApp as text: they become one
 * clean page on the user's own my.sahbi.tn URL, and the chat only receives
 * the link. Pure renderers, unit-tested.
 */

import { escapeHtml } from "./dashboard";

/** Heuristic: a WhatsApp bubble is not the place for this answer. */
export function needsExternalPage(text: string): boolean {
  if (text.trim().length > 1000) return true;
  return /```|<\s*(?:!doctype|html|head|body|div|span|script|style|section|main|ul|li|table|form|button|h[1-6])\b|(?:^|\n)\s*(?:function|const|let|var|class|def|import|export|SELECT|CREATE TABLE|public function)\s/im.test(
    text,
  );
}

function paragraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => `<p>${escapeHtml(part).replace(/\n/g, "<br>")}</p>`);
}

/** Plain text + ``` fences -> safe HTML (everything escaped). */
export function renderAnswerBody(answer: string): string {
  const parts: string[] = [];
  const fence = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(answer)) !== null) {
    const before = answer.slice(last, match.index);
    if (before.trim()) parts.push(...paragraphs(before));
    const lang = match[1] ? ` class="lang-${escapeHtml(match[1])}"` : "";
    parts.push(`<pre><code${lang}>${escapeHtml(match[2] ?? "")}</code></pre>`);
    last = match.index + match[0].length;
  }
  const rest = answer.slice(last);
  if (rest.trim()) parts.push(...paragraphs(rest));
  return parts.join("\n");
}

/** One self-contained page in the Sahbi palette. */
export function buildAnswerPageHtml(input: {
  answer: string;
  title?: string;
  logoDataUri?: string;
  createdAt?: Date;
}): string {
  const firstLine =
    input.answer
      .split("\n")
      .map((line) => line.replace(/[#*`_]/g, "").trim())
      .find((line) => line.length > 2) ?? "Sahbi";
  const title = (input.title ?? firstLine).slice(0, 90);
  const stamp = (input.createdAt ?? new Date()).toISOString().slice(0, 16).replace("T", " ");

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Sahbi</title>
<style>
  :root{--bg:#f6f1e7;--card:#fffdf7;--fg:#16120e;--green:#2f6b4f;--orange:#e8672b;--line:#16120e}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font-family:system-ui,'Segoe UI',Tahoma,sans-serif;line-height:1.8}
  main{max-width:820px;margin:0 auto;padding:28px 18px 60px}
  header{display:flex;align-items:center;gap:12px;margin-bottom:18px}
  .logo{width:46px;height:46px;border-radius:50%;background:var(--fg);color:var(--bg);display:grid;place-items:center;font-weight:900;font-size:20px;overflow:hidden;flex:none}
  .logo img{width:100%;height:100%;object-fit:cover;display:block}
  h1{font-size:20px;margin:0}
  .card{background:var(--card);border:3px solid var(--line);border-radius:18px;padding:20px 22px;box-shadow:4px 4px 0 0 var(--line);overflow-wrap:anywhere}
  p{font-size:15px;line-height:1.95;margin:0 0 14px}
  p:last-child{margin-bottom:0}
  pre{background:#16120e;color:#f6f1e7;border-radius:12px;padding:14px;overflow:auto;direction:ltr;text-align:left;font-size:12.5px;line-height:1.6;margin:14px 0;white-space:pre-wrap;overflow-wrap:anywhere}
  code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  footer{margin-top:22px;text-align:center;font-size:10px;letter-spacing:.08em;opacity:.6}
  footer a{color:inherit;font-weight:800}
</style>
</head>
<body>
<main>
  <header>
    <span class="logo">${input.logoDataUri ? `<img src="${escapeHtml(input.logoDataUri)}" alt="Sahbi">` : "S"}</span>
    <h1>Sahbi</h1>
  </header>
  <section class="card">
    ${renderAnswerBody(input.answer)}
  </section>
  <footer>
    ${escapeHtml(stamp)} · FX, lab. · <a href="https://sahbi.tn/privacy">الخصوصية</a> · <a href="https://sahbi.tn/terms">الشروط</a> · <a href="https://sahbi.tn">Sahbi.tn</a>
  </footer>
</main>
</body>
</html>`;
}
