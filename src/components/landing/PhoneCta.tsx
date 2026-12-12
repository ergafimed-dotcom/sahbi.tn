"use client";

/**
 * Device-aware WhatsApp CTA.
 * - Mobile: phone input + direct wa.me launch with the opening message.
 * - Desktop: quick-connect card with a server-generated QR code, the business
 *   number with copy-to-clipboard, and a WhatsApp Web/Desktop link.
 */

import { useEffect, useId, useState, useSyncExternalStore, type FormEvent } from "react";

import { buildConnectLink, buildWhatsAppWebLink, chooseConnectFlow } from "@/lib/connect";
import { getPublicEnv } from "@/lib/env/public";
import { DEFAULT_COUNTRY_CODE, normalizePhone } from "@/lib/phone";

const INPUT_CLASSES =
  "min-h-11 min-w-0 flex-1 border border-border bg-background px-4 py-3 text-base text-foreground placeholder:text-faint focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const PRIMARY_BUTTON_CLASSES =
  "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 bg-accent px-6 text-sm font-black uppercase tracking-[0.14em] text-accent-foreground transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const SECONDARY_BUTTON_CLASSES =
  "inline-flex min-h-11 items-center justify-center border border-border px-4 text-xs font-bold uppercase tracking-[0.12em] text-muted transition-colors hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

function subscribeViewport(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

function getViewportWidth(): number {
  return window.innerWidth;
}

/** SSR renders the mobile (direct) flow; the client switches after hydration. */
function getServerViewportWidth(): number {
  return 0;
}

export function PhoneCta({ qrSvg }: { qrSvg: string | null }) {
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const [value, setValue] = useState(DEFAULT_COUNTRY_CODE);
  const [error, setError] = useState<string | null>(null);
  const [waLink, setWaLink] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const viewportWidth = useSyncExternalStore(
    subscribeViewport,
    getViewportWidth,
    getServerViewportWidth,
  );
  const flow = chooseConnectFlow(viewportWidth);

  const { whatsappNumber, openingMessage } = getPublicEnv();

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setModalOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [modalOpen]);

  if (whatsappNumber === null) {
    return (
      <div className="border border-border bg-surface p-4 sm:p-5">
        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-accent">
          Bientôt sur WhatsApp
        </p>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Sahbi n’est pas encore joignable. Le numéro WhatsApp sera publié ici dès qu’il sera
          prêt.
        </p>
        <button type="button" disabled className={`mt-4 ${SECONDARY_BUTTON_CLASSES}`}>
          Bientôt disponible
        </button>
      </div>
    );
  }

  const businessNumber = whatsappNumber;
  const directLink = buildConnectLink(businessNumber, openingMessage);

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();

    const result = normalizePhone(value);
    if (!result.ok) {
      setError(
        result.error === "EMPTY"
          ? "Saisis ton numéro WhatsApp pour continuer."
          : "Numéro invalide. Exemple : +216 50 123 456.",
      );
      setWaLink(null);
      return;
    }

    setError(null);
    setWaLink(directLink);
    window.open(directLink, "_blank", "noopener,noreferrer");
  }

  async function copyNumber(): Promise<void> {
    try {
      await navigator.clipboard.writeText(businessNumber);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const hasError = error !== null;

  return (
    <div className="w-full">
      {flow === "qr" ? (
        <div className="border border-border bg-surface p-4 sm:p-5">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-accent">
            Connexion rapide
          </p>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
            Scanne le QR code avec ton téléphone pour ouvrir la conversation, ou utilise
            WhatsApp directement sur cet ordinateur.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className={PRIMARY_BUTTON_CLASSES}
            >
              Afficher le QR code
              <span aria-hidden="true">▦</span>
            </button>
            <a
              href={buildWhatsAppWebLink(openingMessage)}
              target="_blank"
              rel="noopener noreferrer"
              className={SECONDARY_BUTTON_CLASSES}
            >
              WhatsApp Web
            </a>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="w-full">
          <label
            htmlFor={inputId}
            className="block text-xs font-bold uppercase tracking-[0.2em] text-muted"
          >
            Ton numéro WhatsApp
          </label>

          <div className="mt-2 flex flex-col gap-3 sm:flex-row">
            <input
              id={inputId}
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              spellCheck={false}
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                if (error !== null) setError(null);
                if (waLink !== null) setWaLink(null);
              }}
              aria-invalid={hasError}
              aria-describedby={hasError ? `${hintId} ${errorId}` : hintId}
              className={INPUT_CLASSES}
              placeholder="+216 50 123 456"
            />

            <button type="submit" className={PRIMARY_BUTTON_CLASSES}>
              Ouvrir WhatsApp
              <span aria-hidden="true">→</span>
            </button>
          </div>

          <p id={hintId} className="mt-2 text-xs leading-relaxed text-faint">
            Format tunisien par défaut (+216). Rien n’est envoyé sans ton accord : WhatsApp
            s’ouvre avec un message pré-rempli.
          </p>

          {hasError ? (
            <p
              id={errorId}
              role="alert"
              className="mt-2 border-l-2 border-danger pl-3 text-sm font-medium text-danger"
            >
              {error}
            </p>
          ) : null}

          {waLink !== null && !hasError ? (
            <p className="mt-3 text-sm text-muted">
              WhatsApp s’ouvre dans un nouvel onglet.{" "}
              <a
                href={waLink}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-accent underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
              >
                Ouvrir le lien manuellement
              </a>
            </p>
          ) : null}
        </form>
      )}

      {modalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setModalOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="whatsapp-qr-title"
            className="max-h-[90dvh] w-full max-w-md overflow-y-auto border border-border bg-background p-5 shadow-2xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2
                  id="whatsapp-qr-title"
                  className="text-lg font-black tracking-tight text-foreground"
                >
                  Connecte-toi sur WhatsApp
                </h2>
                <p className="mt-1 text-xs uppercase tracking-[0.16em] text-faint">
                  Scanne avec ton téléphone
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Fermer"
                autoFocus
                className="flex h-9 w-9 shrink-0 items-center justify-center border border-border text-muted transition-colors hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                ✕
              </button>
            </div>

            <div className="mt-5 flex justify-center">
              {qrSvg ? (
                <div
                  className="w-56 max-w-full bg-white p-3 [&_svg]:block [&_svg]:h-auto [&_svg]:w-full"
                  dangerouslySetInnerHTML={{ __html: qrSvg }}
                />
              ) : (
                <p className="border border-border p-4 text-center text-sm text-muted">
                  QR code indisponible. Utilise le numéro ci-dessous.
                </p>
              )}
            </div>

            <div className="mt-5 flex items-center justify-between gap-3 border border-border bg-surface px-3 py-2">
              <code className="text-sm font-bold tracking-wide text-foreground">
                {businessNumber}
              </code>
              <button
                type="button"
                onClick={() => void copyNumber()}
                className="border border-border px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-muted transition-colors hover:border-accent hover:text-accent"
              >
                {copied ? "Copié ✓" : "Copier"}
              </button>
            </div>
            <p aria-live="polite" className="mt-1 min-h-4 text-[10px] uppercase tracking-[0.14em] text-ok">
              {copied ? "Numéro copié" : ""}
            </p>

            <p className="mt-3 text-xs leading-relaxed text-faint">
              Message pré-rempli : «&nbsp;{openingMessage}&nbsp;»
            </p>

            <div className="mt-5 flex flex-col gap-2">
              <a
                href={buildWhatsAppWebLink(openingMessage)}
                target="_blank"
                rel="noopener noreferrer"
                className={PRIMARY_BUTTON_CLASSES}
              >
                Ou utiliser WhatsApp sur cet ordinateur
              </a>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className={SECONDARY_BUTTON_CLASSES}
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
