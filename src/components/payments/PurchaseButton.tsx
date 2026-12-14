"use client";

/**
 * Checkout button for a plan or a credit pack.
 *
 * With a known session code (the account page) it starts the checkout
 * directly. Without one (the public pricing page) it opens a small code field
 * first. The server resolves the price: nothing money-related is sent here.
 */

import { useState } from "react";

import type { CheckoutItem } from "@/lib/payments/catalog";
import type { SiteLang } from "@/lib/site-language";

const STORAGE_KEY = "sahbi-session";

const TXT = {
  fr: {
    codeLabel: "Ton code CONNECT",
    placeholder: "CONNECT:…",
    pay: "Continuer",
    opening: "…",
    missingCode: "Entre ton code CONNECT (page Mon compte) ou ouvre /compte.",
    unavailable:
      "Le paiement en ligne arrive bientôt. En attendant, recharge via WhatsApp depuis la page Tarifs.",
    tooMany: "Trop de tentatives. Attends une minute.",
    failed: "Paiement impossible maintenant.",
  },
  ar: {
    codeLabel: "كود CONNECT متاعك",
    placeholder: "CONNECT:…",
    pay: "كمّل",
    opening: "…",
    missingCode: "دخّل كود CONNECT (صفحة حسابك) ولا حل /compte.",
    unavailable:
      "الخلاص على الإنترنت جاي قريب. في الوقت هذا، اشحن عبر واتساب من صفحة الباقات.",
    tooMany: "برشا محاولات. استنّى دقيقة.",
    failed: "ما نجمناش نكمّلو الخلاص توة.",
  },
} as const;

export function PurchaseButton({
  item,
  label,
  code = null,
  lang = "fr",
  variant = "primary",
}: {
  item: CheckoutItem;
  label: string;
  /** Known session code: skips the input and starts the checkout at once. */
  code?: string | null;
  lang?: SiteLang;
  variant?: "primary" | "secondary";
}) {
  const t = TXT[lang];
  const [open, setOpen] = useState(false);
  const [sessionCode, setSessionCode] = useState(code ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function storedCode(): string {
    try {
      return window.localStorage.getItem(STORAGE_KEY) ?? "";
    } catch {
      return "";
    }
  }

  async function pay(): Promise<void> {
    const session = (code ?? sessionCode).trim() || storedCode();
    if (!session) {
      setError(t.missingCode);
      setOpen(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/payments/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: session, item }),
      });
      const payload = (await response.json()) as { url?: string; error?: string; message?: string };
      if (!response.ok || !payload.url) {
        setError(
          response.status === 503
            ? t.unavailable
            : response.status === 429
              ? t.tooMany
              : (payload.message ?? payload.error ?? t.failed),
        );
        setOpen(true);
        return;
      }
      window.location.assign(payload.url);
    } catch {
      setError(t.failed);
    } finally {
      setBusy(false);
    }
  }

  const buttonClass =
    variant === "primary"
      ? "rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.1em] text-white shadow-[3px_3px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none disabled:opacity-50"
      : "rounded-full border-[3px] border-[var(--fg)] bg-[var(--card-2)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.1em] transition hover:bg-[var(--bg)] disabled:opacity-50";

  return (
    <div className="inline-block">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          if (code) void pay();
          else setOpen((value) => !value);
        }}
        className={buttonClass}
      >
        {busy ? t.opening : `${label} →`}
      </button>

      {open && !code ? (
        <div className="mt-2 rounded-xl border-2 border-dashed border-[var(--fg)]/30 p-3">
          <label
            htmlFor={`checkout-code-${item.kind}-${"plan" in item ? item.plan : item.packId}`}
            className="block text-[9px] font-black uppercase tracking-[0.12em] text-[var(--fg)]/50"
          >
            {t.codeLabel}
          </label>
          <input
            id={`checkout-code-${item.kind}-${"plan" in item ? item.plan : item.packId}`}
            value={sessionCode}
            onChange={(event) => setSessionCode(event.target.value)}
            placeholder={t.placeholder}
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            className="mt-1 w-full rounded-full border-2 border-[var(--fg)]/20 bg-[var(--bg)] px-3 py-1.5 font-mono text-[11px] font-bold outline-none transition focus:border-[var(--fg)]"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void pay()}
            className="mt-2 rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-4 py-1.5 text-[10px] font-black uppercase tracking-[0.1em] text-white shadow-[2px_2px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none disabled:opacity-50"
          >
            {busy ? t.opening : t.pay}
          </button>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mt-2 max-w-xs text-[10px] font-bold leading-relaxed text-[var(--accent)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
