"use client";

/**
 * Invitation form: fills the person’s card, asks the server to mint a
 * SAHBI-XXXXXX code, then shows the direct WhatsApp invite + QR.
 */

import { useState } from "react";

import { GOVERNORATES, HELP_AREAS } from "@/lib/tunisia";
import type { SiteLang } from "@/lib/site-language";

const TXT = {
  fr: {
    firstName: "Prénom",
    lastName: "Nom",
    email: "Email",
    helpArea: "Dans quoi Sahbi t’aide ?",
    governorate: "Gouvernorat",
    whatsapp: "Numéro WhatsApp",
    terms: "J’accepte les",
    termsLink: "conditions d’utilisation",
    submit: "Créer mon code d’invitation",
    submitting: "Création…",
    successTitle: "Ton code est prêt",
    successLead: "Partage-le : ton ami l’active en écrivant à Sahbi.",
    copy: "Copier le code",
    copied: "Copié ✓",
    qrNote: "Scanne ce QR pour ouvrir WhatsApp avec ton code.",
    invite: "Inviter sur WhatsApp",
    errorGeneric: "Impossible de créer le code maintenant. Réessaie.",
    errorValidation: "Vérifie les champs (email, WhatsApp, conditions).",
    errorRate: "Trop de demandes. Attends une minute.",
  },
  ar: {
    firstName: "الاسم",
    lastName: "اللقب",
    email: "البريد الإلكتروني",
    helpArea: "في شنوة يعاونك Sahbi؟",
    governorate: "الولاية",
    whatsapp: "رقم واتساب",
    terms: "نوافق على",
    termsLink: "شروط الاستخدام",
    submit: "اعمل كود الدعوة",
    submitting: "قاعدين نعملو…",
    successTitle: "كودك جاهز",
    successLead: "شاركوا: صاحبك يفعّلو كي يكتب لـ Sahbi.",
    copy: "انسخ الكود",
    copied: "تنسخ ✓",
    qrNote: "امسح رمز QR باش تحل واتساب بالكود متاعك.",
    invite: "ادعُ على واتساب",
    errorGeneric: "ما نجمناش نعملو الكود توة. عاود جرّب.",
    errorValidation: "تحقق من الخانات (البريد، واتساب، الموافقة).",
    errorRate: "برشا طلبات. استنّى دقيقة.",
  },
} as const;

interface InvitationResult {
  inviteCode: string;
  firstName: string;
  lastName: string;
}

export function InviterForm({
  lang,
  whatsappNumber,
}: {
  lang: SiteLang;
  whatsappNumber: string;
}) {
  const t = TXT[lang];
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    email: "",
    helpArea: HELP_AREAS[0].fr as string,
    governorate: GOVERNORATES[0].fr as string,
    whatsapp: "",
  });
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InvitationResult | null>(null);
  const [copied, setCopied] = useState(false);

  function update(key: keyof typeof form, value: string): void {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const response = await fetch("/api/inviter", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...form, acceptedTerms: accepted }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        created?: boolean;
        request?: InvitationResult;
        error?: string;
      };
      if (!response.ok || !payload.request) {
        setError(
          response.status === 429
            ? t.errorRate
            : response.status === 400
              ? t.errorValidation
              : t.errorGeneric,
        );
        return;
      }
      setResult(payload.request);
    } catch {
      setError(t.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  async function copyCode(): Promise<void> {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.inviteCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard can be unavailable on http or old browsers.
    }
  }

  if (result) {
    const digits = whatsappNumber.replace(/\D/g, "");
    const message =
      lang === "ar"
        ? `أهلا Sahbi! أنا ${result.firstName} ${result.lastName}. كود الدعوة متاعي: ${result.inviteCode}`
        : `Salut Sahbi ! Je suis ${result.firstName} ${result.lastName}. Mon code d’invitation : ${result.inviteCode}`;
    const link = `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;

    return (
      <div className="invite-result">
        <p className="updated">{t.successTitle}</p>
        <p className="invite-code" dir="ltr">
          {result.inviteCode}
        </p>
        <p className="mt-2 text-sm">{t.successLead}</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <a className="invite-link !mt-0" href={link} target="_blank" rel="noopener noreferrer">
            {t.invite}
          </a>
          <button type="button" className="form-submit" onClick={copyCode}>
            {copied ? t.copied : t.copy}
          </button>
        </div>
        {/* Server-rendered QR SVG: no client QR library. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="invite-qr"
          src={`/api/qr?text=${encodeURIComponent(link)}`}
          alt={`QR ${result.inviteCode}`}
          width={220}
          height={220}
        />
        <p className="mt-2 text-xs">{t.qrNote}</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit}>
      <div className="form-grid">
        <label className="form-field">
          {t.firstName}
          <input
            required
            maxLength={80}
            value={form.firstName}
            onChange={(event) => update("firstName", event.target.value)}
          />
        </label>
        <label className="form-field">
          {t.lastName}
          <input
            required
            maxLength={80}
            value={form.lastName}
            onChange={(event) => update("lastName", event.target.value)}
          />
        </label>
        <label className="form-field">
          {t.email}
          <input
            required
            type="email"
            maxLength={160}
            value={form.email}
            onChange={(event) => update("email", event.target.value)}
          />
        </label>
        <label className="form-field">
          {t.whatsapp}
          <input
            required
            type="tel"
            inputMode="tel"
            placeholder="+216 56 064 590"
            maxLength={30}
            value={form.whatsapp}
            onChange={(event) => update("whatsapp", event.target.value)}
          />
        </label>
        <label className="form-field">
          {t.helpArea}
          <select
            value={form.helpArea}
            onChange={(event) => update("helpArea", event.target.value)}
          >
            {HELP_AREAS.map((area) => (
              <option key={area.fr} value={area.fr}>
                {area[lang]}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          {t.governorate}
          <select
            value={form.governorate}
            onChange={(event) => update("governorate", event.target.value)}
          >
            {GOVERNORATES.map((governorate) => (
              <option key={governorate.fr} value={governorate.fr}>
                {governorate[lang]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-4">
        <label className="form-check">
          <input
            type="checkbox"
            required
            checked={accepted}
            onChange={(event) => setAccepted(event.target.checked)}
          />
          <span>
            {t.terms}{" "}
            <a href="/conditions" target="_blank" rel="noopener noreferrer">
              {t.termsLink}
            </a>
          </span>
        </label>
      </div>

      {error ? (
        <p className="form-error mt-4" role="alert">
          {error}
        </p>
      ) : null}

      <div className="mt-5">
        <button type="submit" className="form-submit" disabled={busy}>
          {busy ? t.submitting : t.submit}
        </button>
      </div>
    </form>
  );
}
