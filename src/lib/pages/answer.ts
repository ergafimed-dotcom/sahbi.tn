/**
 * Long, structured or code-heavy answers never travel through WhatsApp as
 * text: they become one clean page on the user's own private my.sahbi.tn
 * URL, and the chat only receives the link.
 *
 * The renderer accepts a small, safe Markdown subset (headings, lists,
 * tables, quotes, inline code/bold/links and fenced code). Every piece of
 * user content is escaped; only our own tags are emitted. Pure renderers,
 * unit-tested without a browser or a network.
 */

import { escapeHtml } from "./dashboard";
import { stripEmDashes } from "@/lib/text/style";

/** Above this many characters an answer is always published as a page. */
export const LONG_ANSWER_PAGE_THRESHOLD = 650;

function isTableSeparator(line: string): boolean {
  if (!line.includes("-")) return false;
  const cells = line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

function isTableStart(lines: readonly string[], index: number): boolean {
  const line = lines[index] ?? "";
  if (!line.includes("|")) return false;
  const next = lines[index + 1];
  return typeof next === "string" && isTableSeparator(next);
}

/** Heuristic: a WhatsApp bubble is not the place for this answer. */
export function needsExternalPage(text: string): boolean {
  const clean = text.trim();
  if (clean.length > LONG_ANSWER_PAGE_THRESHOLD) return true;
  if (
    /```|<\s*(?:!doctype|html|head|body|div|span|script|style|section|main|ul|li|table|form|button|h[1-6])\b|(?:^|\n)\s*(?:function|const|let|var|class|def|import|export|SELECT|CREATE TABLE|public function)\s/im.test(
      clean,
    )
  ) {
    return true;
  }
  const headings = clean.match(/^\s{0,3}#{1,3}\s+\S/gm) ?? [];
  if (headings.length >= 3) return true;
  const lines = clean.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (isTableStart(lines, i)) return true;
  }
  const listItems = clean.match(/(?:^|\n)\s*(?:[-*•]|\d+[.)])\s+\S/g) ?? [];
  return listItems.length >= 9;
}

function renderInline(raw: string): string {
  const parts: string[] = [];
  const link = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = link.exec(raw)) !== null) {
    if (match.index > last) parts.push(formatEscaped(raw.slice(last, match.index)));
    const href = match[2] ?? "";
    const label = formatEscaped(match[1] ?? "");
    if (/^https?:\/\//i.test(href)) {
      parts.push(
        `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`,
      );
    } else {
      parts.push(label);
    }
    last = match.index + match[0].length;
  }
  if (last < raw.length) parts.push(formatEscaped(raw.slice(last)));
  return parts.join("");
}

function formatEscaped(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`\n]+)`/g, "<code>$1</code>");
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function renderTable(
  lines: readonly string[],
  start: number,
): { html: string; next: number } {
  const header = splitRow(lines[start] ?? "");
  let index = start + 2;
  const rows: string[][] = [];
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (line.trim() === "" || !line.includes("|")) break;
    rows.push(splitRow(line));
    index++;
  }
  const head = header.map((cell) => `<th>${renderInline(cell)}</th>`).join("");
  const body = rows
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${renderInline(cell)}</td>`).join("")}</tr>`,
    )
    .join("");
  return {
    html: `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`,
    next: index,
  };
}

const HEADING = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const UNORDERED = /^\s*[-*•]\s+(?:\[[ xX]\]\s+)?(.*)$/;
const ORDERED = /^\s*\d+[.)]\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?/;
const RULE = /^\s{0,3}(?:---+|\*\*\*+|___+)\s*$/;

function startsBlock(lines: readonly string[], index: number): boolean {
  const line = lines[index] ?? "";
  return (
    HEADING.test(line) ||
    UNORDERED.test(line) ||
    ORDERED.test(line) ||
    QUOTE.test(line) ||
    RULE.test(line) ||
    isTableStart(lines, index)
  );
}

function renderMarkdown(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      i++;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const tag = (heading[1]?.length ?? 1) <= 2 ? "h2" : "h3";
      out.push(`<${tag}>${renderInline(heading[2] ?? "")}</${tag}>`);
      i++;
      continue;
    }

    if (RULE.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }

    if (isTableStart(lines, i)) {
      const table = renderTable(lines, i);
      out.push(table.html);
      i = table.next;
      continue;
    }

    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i] ?? "")) {
        quoted.push(renderInline((lines[i] ?? "").replace(QUOTE, "")));
        i++;
      }
      out.push(`<blockquote><p>${quoted.join("<br>")}</p></blockquote>`);
      continue;
    }

    if (UNORDERED.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const match = UNORDERED.exec(lines[i] ?? "");
        if (!match) break;
        items.push(`<li>${renderInline(match[1] ?? "")}</li>`);
        i++;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    if (ORDERED.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const match = ORDERED.exec(lines[i] ?? "");
        if (!match) break;
        items.push(`<li>${renderInline(match[1] ?? "")}</li>`);
        i++;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    const paragraph: string[] = [];
    while (i < lines.length) {
      const current = lines[i] ?? "";
      if (current.trim() === "") break;
      if (paragraph.length > 0 && startsBlock(lines, i)) break;
      paragraph.push(renderInline(current.trim()));
      i++;
    }
    if (paragraph.length > 0) {
      out.push(`<p>${paragraph.join("<br>")}</p>`);
    } else {
      // Safety: never loop forever on an unexpected construct.
      i++;
    }
  }
  return out.join("\n");
}

/** Plain text + Markdown subset + ``` fences -> safe HTML (all escaped). */
export function renderAnswerBody(answer: string): string {
  const parts: string[] = [];
  const clean = stripEmDashes(answer).replace(/\r\n?/g, "\n");
  const fence = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(clean)) !== null) {
    const before = clean.slice(last, match.index);
    if (before.trim()) parts.push(renderMarkdown(before.trim()));
    const lang = match[1] ? ` class="lang-${escapeHtml(match[1])}"` : "";
    parts.push(`<pre><code${lang}>${escapeHtml(match[2] ?? "")}</code></pre>`);
    last = match.index + match[0].length;
  }
  const rest = clean.slice(last);
  if (rest.trim()) parts.push(renderMarkdown(rest.trim()));
  return parts.join("\n");
}

function plainTitleFromInline(value: string): string {
  return value
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#]/g, "")
    .trim();
}

function extractHeading(answer: string): { title: string; body: string } | null {
  const lines = answer.replace(/\r\n?/g, "\n").split("\n");
  const index = lines.findIndex((line) => line.trim().length > 0);
  if (index < 0) return null;
  const match = HEADING.exec(lines[index] ?? "");
  if (!match) return null;
  const title = plainTitleFromInline(match[2] ?? "").slice(0, 90);
  if (!title) return null;
  const body = [...lines.slice(0, index), ...lines.slice(index + 1)]
    .join("\n")
    .trimStart();
  return { title, body };
}

function firstContentTitle(answer: string): string {
  return (
    answer
      .split("\n")
      .map((line) => plainTitleFromInline(line.replace(/^#{1,6}\s+/, "")))
      .find((line) => line.length > 2) ?? "Sahbi"
  );
}

/** Visible page title (and project-list title) for answer content. */
export function answerPageTitle(answer: string, provided?: string): string {
  const explicit = provided?.trim();
  const heading = extractHeading(answer);
  return (explicit || heading?.title || firstContentTitle(answer) || "Sahbi").slice(0, 90);
}

/** One self-contained page in the Sahbi palette (close to sahbi.tn). */
export function buildAnswerPageHtml(input: {
  answer: string;
  title?: string;
  logoDataUri?: string;
  createdAt?: Date;
}): string {
  const heading = extractHeading(input.answer);
  const title = answerPageTitle(input.answer, input.title);
  const body = heading && heading.title === title ? heading.body : input.answer;
  const stamp = (input.createdAt ?? new Date()).toISOString().slice(0, 16).replace("T", " ");

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(title)} · Sahbi</title>
<style>
  :root{--bg:#f6f1e7;--card:#fffdf7;--fg:#16120e;--green:#2f6b4f;--orange:#e8672b;--line:#16120e}
  *{box-sizing:border-box}
  html{-webkit-text-size-adjust:100%}
  body{margin:0;background:var(--bg);color:var(--fg);font-family:system-ui,'Segoe UI',Tahoma,sans-serif;line-height:1.85;
    background-image:radial-gradient(circle at 12% 0%,rgba(232,103,43,.10),transparent 42%),radial-gradient(circle at 88% 8%,rgba(47,107,79,.10),transparent 40%)}
  main{max-width:820px;margin:0 auto;padding:26px 18px 60px}
  header{display:flex;align-items:center;gap:12px;margin-bottom:16px}
  .logo{width:46px;height:46px;border-radius:50%;background:var(--fg);color:var(--bg);display:grid;place-items:center;font-weight:900;font-size:20px;overflow:hidden;border:2px solid var(--line);flex:none}
  .logo img{width:100%;height:100%;object-fit:cover;display:block}
  .brand{font-weight:900;font-size:19px;line-height:1.2}
  .brand small{display:block;font-size:10px;letter-spacing:.08em;opacity:.55;font-weight:700}
  .hero{background:var(--fg);color:var(--bg);border:3px solid var(--line);border-radius:20px;padding:16px 18px;box-shadow:5px 5px 0 0 var(--orange);margin-bottom:16px}
  .hero h1{font-size:22px;line-height:1.4;margin:0;letter-spacing:-.01em}
  .hero p{margin:4px 0 0;font-size:12px;opacity:.72}
  .card{background:var(--card);border:3px solid var(--line);border-radius:20px;padding:20px 22px;box-shadow:4px 4px 0 0 var(--line);overflow-wrap:anywhere}
  h2{font-size:18px;line-height:1.5;margin:22px 0 10px;padding-bottom:6px;border-bottom:2px dashed rgba(22,18,14,.25)}
  h3{font-size:15.5px;line-height:1.55;margin:18px 0 8px}
  h2:first-child,h3:first-child{margin-top:0}
  p{font-size:15px;line-height:1.95;margin:0 0 14px}
  p:last-child{margin-bottom:0}
  ul,ol{margin:0 0 14px;padding:0 22px 0 0}
  li{font-size:15px;line-height:1.85;margin:6px 0}
  li::marker{color:var(--green);font-weight:900}
  strong{font-weight:900}
  a{color:var(--green);font-weight:800;text-decoration-thickness:2px;text-underline-offset:3px}
  blockquote{margin:14px 0;padding:10px 14px;border-right:5px solid var(--orange);background:rgba(232,103,43,.08);border-radius:12px}
  blockquote p{margin:0;font-size:14px}
  .table-wrap{overflow-x:auto;margin:14px 0;border:2px solid var(--line);border-radius:12px}
  table{border-collapse:collapse;width:100%;min-width:420px;font-size:13.5px;background:#fff}
  th,td{text-align:right;padding:9px 11px;border-bottom:1px solid rgba(22,18,14,.16);vertical-align:top}
  th{background:var(--fg);color:var(--bg);font-weight:800;font-size:12.5px}
  tr:last-child td{border-bottom:0}
  code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  :not(pre)>code{background:rgba(22,18,14,.07);border-radius:6px;padding:1px 5px;font-size:.9em;direction:ltr;unicode-bidi:embed}
  pre{background:#16120e;color:#f6f1e7;border-radius:12px;padding:14px;overflow:auto;direction:ltr;text-align:left;font-size:12.5px;line-height:1.65;margin:14px 0;white-space:pre-wrap;overflow-wrap:anywhere;border:2px solid var(--line)}
  pre code{color:inherit}
  hr{border:0;border-top:2px dashed rgba(22,18,14,.3);margin:18px 0}
  footer{margin-top:22px;text-align:center;font-size:10px;letter-spacing:.08em;opacity:.6}
  footer a{color:inherit;font-weight:800}
  @media(max-width:520px){main{padding:20px 14px 48px}.card{padding:16px 15px;border-radius:16px}.hero h1{font-size:19px}p,li{font-size:14.5px}}
</style>
</head>
<body>
<main>
  <header>
    <span class="logo">${input.logoDataUri ? `<img src="${escapeHtml(input.logoDataUri)}" alt="Sahbi">` : "S"}</span>
    <div class="brand">Sahbi<small>sahbi.tn</small></div>
  </header>
  <section class="hero">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(stamp)} · صفحة خاصة بك</p>
  </section>
  <section class="card">
    ${renderAnswerBody(body)}
  </section>
  <footer>
    FX, lab. · <a href="https://sahbi.tn/privacy">الخصوصية</a> · <a href="https://sahbi.tn/terms">الشروط</a> · <a href="https://sahbi.tn">Sahbi.tn</a>
  </footer>
</main>
</body>
</html>`;
}
