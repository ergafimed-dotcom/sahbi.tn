"use client";

import { useEffect, useMemo, useState } from "react";

import type { SiteLang } from "@/lib/site-language";

const REFERRAL_KEY = "sahbi-referral";
const SESSION_KEY = "sahbi-session";

const TXT = {
  fr: {
    start: "Démarrer sur WhatsApp",
    dialogLabel: "Sahbi est dans ta messagerie",
    close: "Fermer",
    title: "Sahbi est dans ta messagerie.",
    lead: "Scanne pour envoyer un message à Sahbi sur WhatsApp depuis ton téléphone.",
    preparing: "Préparation de ta session…",
    sessionFailed: "Session impossible.",
    qrAlt: "QR code pour ouvrir WhatsApp avec le message prérempli",
    noNumber: "Numéro non configuré",
    copy: "Copier",
    copied: "Copié ✓",
    referralLabel: "Code d’invitation (recommandé)",
    referralHint:
      "Ton hôte gagne +25 crédits après vérification de ton WhatsApp, et toi tu démarres avec 200 crédits.",
    openWhatsApp: "Ouvrir WhatsApp",
    openWeb: "Continuer vers WhatsApp Web",
    footer: "Aucune application Sahbi à installer. Gratuit.",
  },
  ar: {
    start: "ابدأ على واتساب",
    dialogLabel: "Sahbi في الماساج متاعك",
    close: "سدّ",
    title: "Sahbi في الماساج متاعك.",
    lead: "امسح الرمز باش تبعث رسالة لـ Sahbi على واتساب من تليفونك.",
    preparing: "قاعدين نجهزو جلستك…",
    sessionFailed: "ما نجمناش نعملو الجلسة.",
    qrAlt: "رمز QR باش تحل واتساب باالرسالة الجاهزة",
    noNumber: "الرقم موش مضبوط",
    copy: "انسخ",
    copied: "تنسخ ✓",
    referralLabel: "كود الدعوة (موصى بيه)",
    referralHint:
      "صاحبك يربح +25 نقطة من بعد ما يثبّت واتسابو، وأنت تبدأ بـ200 نقطة.",
    openWhatsApp: "حل واتساب",
    openWeb: "كمّل في واتساب ويب",
    footer: "ما فمّاش تطبيق Sahbi تحمّلو. مجاني.",
  },
} as const;

function normalizeReferral(input: string): string {
  const value = input.trim().toUpperCase();
  if (!value) return "";
  return value.startsWith("SAHBI-") ? value : `SAHBI-${value}`;
}

function formatPhone(digits: string): string {
  if (!digits) return "";
  const cc = digits.startsWith("216") ? "216" : digits.slice(0, 1);
  const rest = digits.slice(cc.length);
  return `+${cc} ${rest.replace(/(\d{3})(?=\d)/g, "$1 ")}`.trim();
}

/**
 * Pally-style connect window: the button opens a card with the prefilled
 * WhatsApp message, a direct QR code, the number and the friend code.
 *
 * The message carries the SHORT session ref (IF654C), not the long CONNECT
 * code: the assistant resolves it before opening the session.
 */
export function ConnectModal({
  whatsappNumber,
  code = null,
  shortRef = null,
  referral = null,
  label,
  lang = "fr",
}: {
  whatsappNumber: string | null;
  code?: string | null;
  shortRef?: string | null;
  referral?: string | null;
  label?: string;
  lang?: SiteLang;
}) {
  const t = TXT[lang];
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState<{ code: string; short: string | null } | null>(
    code ? { code, short: shortRef } : null,
  );
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [friendCode, setFriendCode] = useState(referral ?? "");
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent): void {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    queueMicrotask(() => setOrigin(window.location.origin));
  }, []);

  useEffect(() => {
    if (referral) return;
    queueMicrotask(() => {
      try {
        const fromUrl = new URLSearchParams(window.location.search).get("ref");
        const stored = window.localStorage.getItem(REFERRAL_KEY);
        const value = fromUrl ?? stored;
        if (value) setFriendCode(normalizeReferral(value));
      } catch {
        // storage disabled: the field stays empty
      }
    });
  }, [referral]);

  /** Creates the session once, so the message can carry its short ref. */
  async function ensureSession(): Promise<void> {
    if (session?.short || session?.code || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          create: true,
          referral: normalizeReferral(friendCode) || undefined,
        }),
      });
      const payload = (await response.json()) as {
        code?: string;
        shortCode?: string;
        error?: string;
      };
      if (!response.ok || !payload.code) {
        throw new Error(payload.error ?? t.sessionFailed);
      }
      setSession({ code: payload.code, short: payload.shortCode ?? null });
      try {
        window.localStorage.setItem(SESSION_KEY, payload.code);
      } catch {
        // storage disabled: the account page will ask for the code
      }
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : t.sessionFailed);
    } finally {
      setCreating(false);
    }
  }

  function openModal(): void {
    setOpen(true);
    void ensureSession();
  }

  const message = useMemo(() => {
    const parts = ["Ahla ya Sahbi !"];
    if (session?.short) parts.push(`ref ${session.short}`);
    else if (session?.code) parts.push(`hetha code mte3i ${session.code}`);
    if (parts.length === 1) parts.push("N7eb n3tik 3aslema.");
    return parts.join(" ");
  }, [session]);

  const digits = (whatsappNumber ?? "").replace(/\D/g, "");
  const waHref = digits
    ? `https://api.whatsapp.com/send/?phone=${digits}&text=${encodeURIComponent(message)}&type=phone_number&app_absent=0`
    : null;
  const webHref = digits
    ? `https://web.whatsapp.com/send?phone=${digits}&text=${encodeURIComponent(message)}`
    : null;
  // The QR goes through /r/<ref> so the scan is recorded in the database before
  // WhatsApp opens. On localhost the phone cannot reach the dev server, so the
  // QR stays on the direct WhatsApp link.
  const isLocalOrigin = !origin || /localhost|127\.0\.0\.1/.test(origin);
  const qrHref =
    session?.short && origin && !isLocalOrigin ? `${origin}/r/${session.short}` : waHref;

  function changeFriendCode(value: string): void {
    setFriendCode(value);
    try {
      window.localStorage.setItem(REFERRAL_KEY, normalizeReferral(value));
    } catch {
      // ignore
    }
  }

  async function copyNumber(): Promise<void> {
    try {
      await navigator.clipboard.writeText(`+${digits}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className="inline-flex items-center gap-2 rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-7 py-4 text-sm font-black uppercase tracking-[0.1em] text-white shadow-[6px_6px_0_0_var(--fg)] transition hover:translate-x-1 hover:translate-y-1 hover:shadow-none"
      >
        {label ?? t.start} <span aria-hidden="true">→</span>
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center overflow-y-auto bg-black/55 p-4 backdrop-blur-sm"
          onClick={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t.dialogLabel}
            className="relative my-auto w-full max-w-md rounded-[2rem] border-[3px] border-[var(--fg)] bg-[var(--bg)] p-6 text-[var(--fg)] shadow-[10px_10px_0_0_var(--fg)] sm:p-8"
          >
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t.close}
              className="absolute end-4 top-4 flex h-9 w-9 items-center justify-center rounded-full border-2 border-[var(--fg)]/20 text-xl leading-none transition hover:border-[var(--fg)]"
            >
              ×
            </button>

            <h2 className="lab-display px-6 text-center text-2xl font-extrabold leading-tight">
              {t.title}
            </h2>
            <p className="mt-2 text-center text-sm font-medium leading-relaxed text-[var(--fg)]/60">
              {t.lead}
            </p>

            <div
              dir="ltr"
              className="mt-5 rounded-xl border-2 border-[var(--fg)]/15 bg-[var(--card)] p-3 text-center font-mono text-[11px] font-bold leading-relaxed [overflow-wrap:anywhere]"
            >
              {message}
            </div>

            {creating ? (
              <p className="mt-2 text-center text-[10px] font-bold text-[var(--fg)]/45">
                {t.preparing}
              </p>
            ) : null}
            {createError ? (
              <p role="alert" className="mt-2 text-center text-[10px] font-bold text-[var(--accent)]">
                {createError}
              </p>
            ) : null}

            <div className="mt-3 flex justify-center">
              <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[var(--fg)] bg-[var(--card)] px-3 py-1 text-[10px] font-black uppercase tracking-[0.1em]">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
                WhatsApp
              </span>
            </div>

            <div className="mx-auto mt-5 w-48 rounded-2xl border-[3px] border-[var(--fg)] bg-white p-2 shadow-[4px_4px_0_0_var(--fg)]">
              {qrHref ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`/api/qr?text=${encodeURIComponent(qrHref)}`}
                  alt={t.qrAlt}
                  width={180}
                  height={180}
                  className="block h-auto w-full"
                />
              ) : (
                <p className="flex aspect-square items-center justify-center text-center text-[10px] font-bold uppercase tracking-wider text-[var(--fg)]/50">
                  {t.noNumber}
                </p>
              )}
            </div>

            <div className="mt-5 flex items-center justify-center gap-2">
              <span dir="ltr" className="font-mono text-sm font-bold">
                {formatPhone(digits) || t.noNumber}
              </span>
              {digits ? (
                <button
                  type="button"
                  onClick={copyNumber}
                  className="rounded-full border-2 border-[var(--fg)]/20 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.08em] transition hover:border-[var(--fg)]"
                >
                  {copied ? t.copied : t.copy}
                </button>
              ) : null}
            </div>

            <label
              htmlFor="connect-friend-code"
              className="mt-5 block text-[10px] font-black uppercase tracking-[0.16em] text-[var(--fg)]/50"
            >
              {t.referralLabel}
            </label>
            <input
              id="connect-friend-code"
              value={friendCode}
              onChange={(event) => changeFriendCode(event.target.value)}
              placeholder="SAHBI-XXXXXX"
              autoComplete="off"
              spellCheck={false}
              dir="ltr"
              className="mt-1 w-full rounded-full border-2 border-[var(--fg)]/20 bg-[var(--card)] px-4 py-2.5 font-mono text-xs font-bold outline-none transition placeholder:text-[var(--fg)]/30 focus:border-[var(--fg)]"
            />
            <p className="mt-2 text-[10px] font-bold leading-relaxed text-[var(--fg)]/45">
              {t.referralHint}
            </p>

            <div className="mt-5 flex flex-col gap-2">
              {waHref ? (
                <a
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-5 py-3 text-center text-[11px] font-black uppercase tracking-[0.14em] text-white shadow-[4px_4px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
                >
                  {t.openWhatsApp}
                </a>
              ) : null}
              {webHref ? (
                <a
                  href={webHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--card)] px-5 py-3 text-center text-[11px] font-black uppercase tracking-[0.14em] transition hover:bg-[var(--card-2)]"
                >
                  {t.openWeb}
                </a>
              ) : null}
            </div>

            <p className="mt-4 text-center text-[10px] font-bold text-[var(--fg)]/45">
              {t.footer}
            </p>
          </div>
        </div>
      ) : null}
    </>
  );
}
