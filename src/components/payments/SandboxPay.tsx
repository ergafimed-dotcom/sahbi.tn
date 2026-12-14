"use client";

/** Sandbox checkout actions: pay (test) or cancel, then the receipt page. */

import { useState } from "react";

import type { SiteLang } from "@/lib/site-language";

const TXT = {
  fr: {
    pay: "Payer (test)",
    cancel: "Annuler",
    busy: "Traitement…",
    failed: "Action impossible. Réessaie.",
  },
  ar: {
    pay: "خلّص (تجربة)",
    cancel: "إلغاء",
    busy: "قاعدين نعالجو…",
    failed: "ما نجمناش نكمّلو. عاود.",
  },
} as const;

export function SandboxPay({
  intentId,
  token,
  lang,
  successUrl,
  failureUrl,
}: {
  intentId: string;
  token: string;
  lang: SiteLang;
  successUrl: string;
  failureUrl: string;
}) {
  const t = TXT[lang];
  const [busy, setBusy] = useState<"paid" | "failed" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function complete(outcome: "paid" | "failed"): Promise<void> {
    setBusy(outcome);
    setError(null);
    try {
      const response = await fetch("/api/payments/sandbox/complete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ intentId, token, outcome }),
      });
      if (!response.ok) {
        setError(t.failed);
        return;
      }
      window.location.assign(outcome === "paid" ? successUrl : failureUrl);
    } catch {
      setError(t.failed);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mt-6 flex flex-wrap gap-2">
      <button
        type="button"
        disabled={busy !== null}
        onClick={() => void complete("paid")}
        className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-5 py-2.5 text-[11px] font-black uppercase tracking-[0.1em] text-white shadow-[3px_3px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none disabled:opacity-50"
      >
        {busy === "paid" ? t.busy : t.pay}
      </button>
      <button
        type="button"
        disabled={busy !== null}
        onClick={() => void complete("failed")}
        className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--card)] px-5 py-2.5 text-[11px] font-black uppercase tracking-[0.1em] transition hover:bg-[var(--card-2)] disabled:opacity-50"
      >
        {busy === "failed" ? t.busy : t.cancel}
      </button>
      {error ? (
        <p role="alert" className="w-full text-xs font-bold text-[var(--accent)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
