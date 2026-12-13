"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

/**
 * Code-based entry. Invitation is the primary path: a new person can enter a
 * host code (SAHBI-XXXXXX) and get a session created with 120 welcome credits
 * while the host receives +25 after the invitee verifies WhatsApp (4 max).
 *
 * The CONNECT code sent by Sahbi on WhatsApp remains available as a fallback.
 */
export function SessionEntry({ variant = "hero" }: { variant?: "hero" | "page" }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [referral, setReferral] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const trimmedCode = code.trim();
  const trimmedReferral = referral.trim();
  const canSubmit = trimmedCode.length >= 3 || trimmedReferral.length >= 3;

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setPending(true);
    try {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(trimmedCode ? { code: trimmedCode } : { create: true }),
          ...(trimmedReferral ? { referral: trimmedReferral } : {}),
        }),
      });
      const payload = (await response.json()) as { code?: string; error?: string };
      if (!response.ok || !payload.code) {
        setError(payload.error ?? "Ce code n’a pas pu être ouvert.");
        return;
      }
      try {
        window.localStorage.setItem("sahbi-session", payload.code);
      } catch {
        // storage disabled: the account page will ask for the code again
      }
      window.dispatchEvent(new Event("sahbi-session-opened"));
      router.push("/compte");
    } catch {
      setError("Connexion impossible. Réessaie.");
    } finally {
      setPending(false);
    }
  }

  const page = variant === "page";
  const inputClass = `w-full rounded-full border-2 border-[var(--fg)]/20 bg-[var(--bg)] px-4 font-mono font-bold text-[var(--fg)] outline-none transition placeholder:text-[var(--fg)]/30 focus:border-[var(--fg)] ${
    page ? "py-3 text-sm" : "py-2.5 text-xs"
  }`;

  return (
    <form
      onSubmit={submit}
      className={`rounded-3xl border-[3px] border-[var(--fg)] bg-[var(--card)] shadow-[6px_6px_0_0_var(--fg)] ${
        page ? "p-6 sm:p-8" : "p-4"
      }`}
    >
      <label
        htmlFor={`session-referral-${variant}`}
        className="block px-1 text-[10px] font-black uppercase tracking-[0.18em] text-[var(--fg)]/60"
      >
        Code d’invitation
      </label>
      <input
        id={`session-referral-${variant}`}
        name="referral"
        value={referral}
        onChange={(event) => {
          const value = event.target.value;
          setReferral(value);
          if (value.trim()) setCode("");
        }}
        placeholder="SAHBI-XXXXXX"
        autoComplete="off"
        spellCheck={false}
        dir="ltr"
        className={`mt-2 ${inputClass}`}
      />
      <p className="mt-2 px-1 text-[10px] font-bold leading-relaxed text-[var(--fg)]/45">
        Recommandé : ton parrain gagne +25 crédits après vérification de ton WhatsApp (4 amis
        max), et tu démarres avec 120 crédits.
      </p>

      <div className="my-4 flex items-center gap-3 px-1">
        <span className="h-px flex-1 bg-[var(--fg)]/15" />
        <span className="text-[9px] font-black uppercase tracking-[0.18em] text-[var(--fg)]/35">
          ou
        </span>
        <span className="h-px flex-1 bg-[var(--fg)]/15" />
      </div>

      <label
        htmlFor={`session-code-${variant}`}
        className="block px-1 text-[10px] font-black uppercase tracking-[0.18em] text-[var(--fg)]/60"
      >
        Ton code de session
      </label>
      <input
        id={`session-code-${variant}`}
        name="code"
        value={code}
        onChange={(event) => {
          const value = event.target.value;
          setCode(value);
          if (value.trim()) setReferral("");
        }}
        placeholder="CONNECT:…"
        autoComplete="off"
        spellCheck={false}
        dir="ltr"
        className={`mt-2 ${inputClass}`}
      />

      <button
        type="submit"
        disabled={pending || !canSubmit}
        className="mt-4 w-full rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-5 py-2.5 text-[11px] font-black uppercase tracking-[0.12em] text-white shadow-[3px_3px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? "…" : trimmedCode ? "Ouvrir →" : "Créer mon compte →"}
      </button>

      {error ? (
        <p role="alert" className="mt-3 px-1 text-xs font-bold text-[var(--accent)]">
          {error}
        </p>
      ) : null}
    </form>
  );
}
