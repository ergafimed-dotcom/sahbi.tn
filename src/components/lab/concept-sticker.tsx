"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

import {
  ASK_KICKER,
  ASK_LINKS,
  ASK_OFFICIAL,
  ASK_QUESTION,
  ASK_SUB,
  ASK_TITLE,
  CAPABILITIES,
  CAPABILITIES_KICKER,
  CAPABILITIES_TITLE,
  CREDITS_KICKER,
  CREDITS_SUB,
  CREDITS_TITLE,
  CREDIT_RULES,
  FAQ_ITEMS,
  FAQ_KICKER,
  FAQ_TITLE,
  FOOTER_BLURB,
  FOOTER_COPY,
  FOOTER_DISCLAIMER,
  HERO_ACCENT,
  HERO_KICKER,
  HERO_LEAD,
  HERO_SUB,
  PLAN_NOTE,
  PLANS_SUB,
  PLANS_TITLE,
  getPlans,
  type Plan,
} from "@/components/lab/content";
import { ChatPhone, Marquee, Reveal } from "@/components/lab/motion-kit";
import { ConnectModal } from "@/components/connect/ConnectModal";
import { ComparisonSection, GallerySection } from "@/components/lab/sticker-sections";
import type { LabData, PhoneMode } from "@/components/lab/types";

const RIBBON = [
  "TÂCHES",
  "RAPPELS",
  "RÉDACTION",
  "DIALECTE TUNISIEN",
  "AGENDA",
  "0 APP",
  "WHATSAPP",
] as const;

function Sticker({
  children,
  rot = 0,
  className = "",
  style,
}: {
  children: ReactNode;
  rot?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      className={`lab-pop inline-flex items-center gap-1.5 rounded-full border-2 border-[var(--fg)] bg-[var(--card)] px-3 py-1.5 text-[10px] font-black uppercase tracking-[0.1em] shadow-[3px_3px_0_0_var(--fg)] ${className}`}
      style={{ transform: `rotate(${rot}deg)`, ...style }}
    >
      {children}
    </span>
  );
}

function PopWords({ text, className }: { text: string; className?: string }) {
  return (
    <span className={className}>
      {text.split(" ").map((word, index) => (
        <motion.span
          key={`${word}-${index}`}
          className="inline-block"
          initial={{ opacity: 0, y: 34, rotate: 7 }}
          whileInView={{ opacity: 1, y: 0, rotate: 0 }}
          viewport={{ once: true, margin: "-40px" }}
          transition={{
            type: "spring",
            stiffness: 200,
            damping: 16,
            delay: index * 0.055,
          }}
        >
          {word}
          {index < text.split(" ").length - 1 ? "\u00A0" : ""}
        </motion.span>
      ))}
    </span>
  );
}

function ProSoonDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent): void {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 backdrop-blur-md"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={(event) => {
            // Close only when the click lands on the backdrop itself.
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Formule Pro bientôt disponible"
            initial={{ opacity: 0, y: 24, scale: 0.96, rotate: -1 }}
            animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 260, damping: 24 }}
            className="relative w-full max-w-sm rounded-[2rem] border-[3px] border-[var(--fg)] bg-[var(--card)] p-7 text-center text-[var(--fg)] shadow-[12px_12px_0_0_var(--fg)]"
          >
            <span className="absolute -right-3 -top-3 rotate-6 rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-3 py-1 text-[10px] font-black uppercase tracking-[0.1em] text-white shadow-[3px_3px_0_0_var(--fg)]">
              Bientôt
            </span>

            <p className="text-[10px] font-black uppercase tracking-[0.22em] text-[var(--fg)]/50">
              Formule Pro
            </p>
            <p className="lab-display mt-3 text-3xl font-extrabold leading-tight">
              Ça arrive bientôt.
            </p>
            <p className="mt-4 text-sm leading-relaxed text-[var(--fg)]/65">
              Le paiement en ligne n’est pas encore ouvert. Sahbi t’offre 200 crédits à l’ouverture :
              les packs et les plans Pro / Studio Pro sont détaillés sur la page Tarifs.
            </p>
            <p className="mt-3 text-xs leading-relaxed text-[var(--fg)]/50">
              Pas de vente ni de QR de paiement pour l’instant. On te préviendra quand Pro sera
              prêt.
            </p>

            <button
              type="button"
              onClick={onClose}
              className="mt-6 w-full rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-5 py-3 text-[11px] font-black uppercase tracking-[0.14em] text-white shadow-[4px_4px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
            >
              Fermer
            </button>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function PlanCard({ plan, onOpenOffer }: { plan: Plan; onOpenOffer: () => void }) {
  const isPro = plan.id === "pro";
  return (
    <motion.article
      whileHover={{ y: -6, rotate: 0 }}
      transition={{ type: "spring", stiffness: 240, damping: 18 }}
      className="relative flex h-full flex-col rounded-[2rem] border-[3px] border-[var(--fg)] p-7 shadow-[10px_10px_0_0_var(--fg)] sm:p-9"
      style={{
        background: isPro ? "var(--accent-3)" : "var(--card)",
        transform: isPro ? "rotate(1.2deg)" : undefined,
      }}
    >
      {isPro ? (
        <span className="absolute -right-4 -top-4 rotate-6 rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-3 py-1.5 text-[10px] font-black uppercase tracking-[0.12em] text-white shadow-[4px_4px_0_0_var(--fg)]">
          Bientôt
        </span>
      ) : null}

      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="lab-display text-4xl font-extrabold tracking-tight">{plan.name}</h3>
          <p className="mt-1 text-[10px] font-black uppercase tracking-[0.16em] text-[var(--fg)]/60">
            {plan.tag}
          </p>
        </div>
        <span className="rounded-full border-2 border-[var(--fg)] bg-[var(--card)] px-3 py-1 text-[10px] font-black uppercase tracking-[0.12em]">
          {isPro ? "Bientôt" : "Gratuit"}
        </span>
      </div>

      <p className="mt-4 text-sm leading-relaxed text-[var(--fg)]/70">{plan.blurb}</p>

      <ul className="mt-6 flex-1 space-y-3">
        {plan.features.map((feature) => (
          <li key={feature.label} className="flex items-start gap-3 text-sm leading-relaxed">
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-[var(--fg)] bg-[var(--accent-2)] text-[10px] font-black text-white">
              ✓
            </span>
            <span className="font-semibold">
              {feature.label}
              {feature.soon ? (
                <span className="ml-2 inline-block rounded-full border-2 border-[var(--fg)] bg-[var(--card)] px-2 py-0.5 align-middle text-[9px] font-black uppercase tracking-[0.1em]">
                  À venir
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>

      {isPro ? (
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onOpenOffer}
            className="inline-flex items-center gap-2 rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent-2)] px-5 py-3 text-[11px] font-black uppercase tracking-[0.14em] text-white shadow-[4px_4px_0_0_var(--fg)] transition hover:-translate-y-0.5 hover:shadow-[6px_6px_0_0_var(--fg)] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
          >
            Bientôt disponible
          </button>
          <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--fg)]/55">
            Paiement en ligne à venir
          </span>
        </div>
      ) : null}

      <p className="mt-7 border-t-2 border-dashed border-[var(--fg)]/30 pt-5 text-[10px] font-black uppercase tracking-[0.14em] text-[var(--fg)]/60">
        {plan.footer}
      </p>

    </motion.article>
  );
}

function CapabilitiesSection() {
  return (
    <section className="relative border-t-[3px] border-[var(--fg)] py-20 sm:py-24">
      <div className="mx-auto w-full max-w-[1240px] px-5 sm:px-8">
        <div className="max-w-2xl">
          <Sticker rot={-2} className="bg-[var(--accent-3)]">
            {CAPABILITIES_KICKER}
          </Sticker>
          <h2 className="lab-display mt-5 text-3xl font-extrabold leading-[0.98] sm:text-5xl">
            <PopWords text={CAPABILITIES_TITLE} />
          </h2>
        </div>

        <ul className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map((capability, index) => (
            <Reveal key={capability.title} delay={index * 0.05} className="h-full">
              <li className="h-full rounded-3xl border-[3px] border-[var(--fg)] bg-[var(--card)] p-6 shadow-[6px_6px_0_0_var(--fg)]">
                <span aria-hidden="true" className="text-2xl">
                  {capability.emoji}
                </span>
                <h3 className="lab-display mt-3 text-xl font-extrabold">{capability.title}</h3>
                <p className="mt-2 text-sm font-medium leading-relaxed text-[var(--fg)]/70">
                  {capability.body}
                </p>
              </li>
            </Reveal>
          ))}
        </ul>
      </div>
    </section>
  );
}

function CreditsSection() {
  return (
    <section
      id="credits"
      className="relative scroll-mt-24 border-t-[3px] border-[var(--fg)] py-20 sm:py-24"
    >
      <div className="mx-auto w-full max-w-[1240px] px-5 sm:px-8">
        <div className="grid gap-10 lg:grid-cols-[1fr_0.85fr] lg:items-center">
          <div>
            <Sticker rot={2} className="bg-[var(--accent-2)] text-white">
              {CREDITS_KICKER}
            </Sticker>
            <h2 className="lab-display mt-5 max-w-2xl text-3xl font-extrabold leading-[0.98] sm:text-5xl">
              <PopWords text={CREDITS_TITLE} />
            </h2>
            <p className="mt-4 max-w-xl text-base font-medium leading-relaxed text-[var(--fg)]/70">
              {CREDITS_SUB}
            </p>
            <div className="mt-8">
              <a
                href="/compte"
                className="inline-flex items-center gap-2 rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-7 py-4 text-sm font-black uppercase tracking-[0.1em] text-white shadow-[6px_6px_0_0_var(--fg)] transition hover:translate-x-1 hover:translate-y-1 hover:shadow-none"
              >
                Ouvrir mon compte <span aria-hidden="true">→</span>
              </a>
            </div>
            <p className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-xs font-bold text-[var(--fg)]/50">
              <span>✓ Sans application</span>
              <span>✓ Dialecte tunisien · Français · Arabe · Anglais</span>
              <span>✓ Conçu en Tunisie</span>
            </p>
          </div>

          <div className="grid gap-4">
            {CREDIT_RULES.map((rule, index) => (
              <Reveal key={rule.label} delay={index * 0.07}>
                <div
                  className={`flex items-center justify-between gap-4 rounded-2xl border-[3px] border-[var(--fg)] p-5 shadow-[5px_5px_0_0_var(--fg)] ${
                    index === 0 ? "bg-[var(--accent-3)]" : "bg-[var(--card)]"
                  }`}
                >
                  <span className="lab-display text-3xl font-extrabold">{rule.amount}</span>
                  <span className="text-right text-sm font-bold">{rule.label}</span>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function FaqSection() {
  return (
    <section
      id="faq"
      className="relative scroll-mt-24 border-t-[3px] border-[var(--fg)] py-20 sm:py-24"
    >
      <div className="mx-auto w-full max-w-[920px] px-5 sm:px-8">
        <div className="max-w-2xl">
          <Sticker rot={-2} className="bg-[var(--card)]">
            {FAQ_KICKER}
          </Sticker>
          <h2 className="lab-display mt-5 text-3xl font-extrabold leading-[0.98] sm:text-5xl">
            <PopWords text={FAQ_TITLE} />
          </h2>
        </div>

        <div className="mt-10 grid gap-4">
          {FAQ_ITEMS.map((item) => (
            <details
              key={item.q}
              className="group rounded-2xl border-[3px] border-[var(--fg)] bg-[var(--card)] p-5 shadow-[4px_4px_0_0_var(--fg)]"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-base font-extrabold [&::-webkit-details-marker]:hidden">
                {item.q}
                <span aria-hidden="true" className="transition group-open:rotate-45">
                  +
                </span>
              </summary>
              <p className="mt-3 text-sm font-medium leading-relaxed text-[var(--fg)]/70">
                {item.a}
              </p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function AskAiSection() {
  return (
    <section className="relative border-t-[3px] border-[var(--fg)] py-20 sm:py-24">
      <div className="mx-auto w-full max-w-[1240px] px-5 sm:px-8">
        <div className="max-w-2xl">
          <Sticker rot={2} className="bg-[var(--accent-3)]">
            {ASK_KICKER}
          </Sticker>
          <h2 className="lab-display mt-5 text-3xl font-extrabold leading-[0.98] sm:text-5xl">
            <PopWords text={ASK_TITLE} />
          </h2>
          <p className="mt-4 max-w-xl text-base font-medium leading-relaxed text-[var(--fg)]/70">
            {ASK_SUB}
          </p>
        </div>

        <div className="mt-8 max-w-2xl rounded-2xl border-[3px] border-[var(--fg)] bg-[var(--card)] p-5 shadow-[5px_5px_0_0_var(--fg)]">
          <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[var(--fg)]/45">
            La question à poser
          </p>
          <p className="mt-2 text-sm font-extrabold leading-relaxed">« {ASK_QUESTION} »</p>
          <p className="mt-3 text-xs font-medium leading-relaxed text-[var(--fg)]/60">
            {ASK_OFFICIAL}{" "}
            <a
              href="https://fxprodart.com"
              target="_blank"
              rel="noopener noreferrer"
              className="font-bold text-[var(--accent)] underline underline-offset-4"
            >
              Fxprodart.com
            </a>
          </p>
        </div>

        <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {ASK_LINKS.map((link, index) => (
            <Reveal key={link.name} delay={index * 0.05} className="h-full">
              <li className="h-full">
                <a
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex h-full flex-col justify-between gap-4 rounded-2xl border-[3px] border-[var(--fg)] bg-[var(--card)] p-5 shadow-[5px_5px_0_0_var(--fg)] transition hover:-translate-y-1 hover:bg-[var(--card-2)]"
                >
                  <span className="lab-display text-lg font-extrabold">{link.name}</span>
                  <span className="text-xs font-bold text-[var(--fg)]/60">Ouvrir →</span>
                </a>
              </li>
            </Reveal>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function ConceptSticker({
  data,
  theme,
  onThemeChange,
}: {
  data: LabData;
  theme: PhoneMode;
  onThemeChange: (mode: PhoneMode) => void;
}) {
  const plans = getPlans();
  const telegramHref =
    data.channels.find((channel) => channel.id === "telegram")?.href ?? null;
  const [offerOpen, setOfferOpen] = useState(false);

  return (
    <div className={`lab-b relative overflow-hidden bg-[var(--bg)] text-[var(--fg)] ${theme === "dark" ? "is-dark" : ""}`}>
      {/* ---------------- Hero ---------------- */}
      <section className="relative overflow-hidden">
        <div
          aria-hidden="true"
          className="lab-dots absolute inset-0 opacity-[0.18] [mask-image:linear-gradient(to_bottom,black,transparent_85%)]"
        />
        <div
          aria-hidden="true"
          className="absolute right-[-6rem] top-[-4rem] h-72 w-72 rounded-full bg-[var(--accent-2)] opacity-20 blur-3xl"
        />

        <div className="relative mx-auto w-full max-w-[1240px] px-5 pb-16 pt-6 sm:px-8 lg:pb-20">
          <header className="flex items-center justify-between gap-4">
            <a href="#top" className="flex items-center gap-3">
              <span className="lab-display flex h-11 w-11 -rotate-3 items-center justify-center rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] text-xl font-black text-white shadow-[4px_4px_0_0_var(--fg)]">
                S
              </span>
              <span className="leading-none">
                <span className="lab-display block text-2xl font-extrabold tracking-tight">Sahbi</span>
                <span className="mt-1 block text-[10px] font-black uppercase tracking-[0.26em] text-[var(--fg)]/50">
                  sahbi.tn
                </span>
              </span>
            </a>

            <div className="flex items-center gap-2">
              <span className="hidden sm:block">
                <Sticker rot={2} className="bg-[var(--accent-3)]">
                  🇹🇳 100% Tunisien
                </Sticker>
              </span>
              <a
                href="/docs"
                className="rounded-full border-2 border-[var(--fg)] bg-[var(--card)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] transition hover:bg-[var(--accent-3)]"
              >
                Docs
              </a>
              <a
                href="#formules"
                className="rounded-full border-2 border-[var(--fg)] bg-[var(--fg)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-[var(--bg)] shadow-[3px_3px_0_0_var(--accent)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
              >
                Formules
              </a>
            </div>
          </header>

          <div className="relative mt-12 grid items-center gap-12 lg:mt-16 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
            <div>
              <Reveal>
                <div className="flex flex-wrap items-center gap-2">
                  <Sticker rot={-2} className="bg-[var(--card)]">
                    {HERO_KICKER}
                  </Sticker>
                  <Sticker rot={3} className="bg-[var(--accent-2)] text-white">
                    {telegramHref ? "WhatsApp + Telegram" : "WhatsApp only"}
                  </Sticker>
                </div>
              </Reveal>

              <h1 className="lab-display mt-6 text-[2.7rem] font-extrabold leading-[0.95] sm:text-[4rem]">
                <PopWords text={HERO_LEAD} />
                <span className="relative mt-1 block w-fit">
                  <motion.span
                    aria-hidden="true"
                    className="absolute -inset-x-2 bottom-1 top-2 -rotate-1 rounded-md bg-[var(--highlight)]"
                    initial={{ scaleX: 0 }}
                    whileInView={{ scaleX: 1 }}
                    viewport={{ once: true }}
                    transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1], delay: 0.4 }}
                    style={{ originX: 0 }}
                  />
                  <span className="relative text-[var(--accent)]">{HERO_ACCENT}.</span>
                </span>
              </h1>

              <Reveal delay={0.15}>
                <p className="mt-6 max-w-xl text-base font-medium leading-relaxed text-[var(--fg)]/70 sm:text-lg">
                  {HERO_SUB}
                </p>
              </Reveal>

              <Reveal delay={0.24}>
                <div className="mt-8 max-w-xl">
                  <ConnectModal whatsappNumber={data.whatsappNumber} />
                  <p className="mt-3 text-xs font-bold text-[var(--fg)]/55">
                    Une nouvelle conversation = un nouveau code CONNECT = 200 crédits offerts.
                  </p>
                  {telegramHref ? (
                    <a
                      href={telegramHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-4 inline-flex items-center gap-2 rounded-md border-[3px] border-[var(--fg)] bg-[var(--card)] px-5 py-3 text-sm font-black text-[var(--fg)] shadow-[3px_3px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
                    >
                      <span aria-hidden="true">✈️</span>
                      Ouvrir le bot Sahbi sur Telegram
                    </a>
                  ) : null}
                  <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
                    <a
                      href="/compte"
                      className="text-xs font-black uppercase tracking-[0.1em] text-[var(--fg)]/60 underline underline-offset-4 hover:text-[var(--accent)]"
                    >
                      J’ai déjà un code CONNECT
                    </a>
                    <a
                      href="#formules"
                      className="inline-flex items-center gap-2 text-xs font-black uppercase tracking-[0.1em] text-[var(--fg)]/60 hover:text-[var(--accent)]"
                    >
                      Voir les formules <span aria-hidden="true">↓</span>
                    </a>
                  </div>
                </div>
              </Reveal>

              <Reveal delay={0.32}>
                <p className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-bold text-[var(--fg)]/55">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[var(--accent-2)]" />
                    Dialecte tunisien · Français · Arabe · Anglais
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                    200 crédits offerts à l’ouverture
                  </span>
                </p>
              </Reveal>
            </div>

            <div className="relative">
              <div
                role="group"
                aria-label="Thème de toute l'interface"
                className="mx-auto mb-5 flex w-fit rounded-full border-[3px] border-[var(--fg)] bg-[var(--card)] p-1 shadow-[3px_3px_0_0_var(--fg)]"
              >
                {(["light", "dark"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={theme === mode}
                    onClick={() => onThemeChange(mode)}
                    className={`rounded-full px-4 py-1.5 text-[10px] font-black uppercase tracking-[0.12em] transition ${
                      theme === mode
                        ? "bg-[var(--fg)] text-[var(--bg)]"
                        : "text-[var(--fg)] hover:bg-[var(--bg-2)]"
                    }`}
                  >
                    {mode === "light" ? "☀ Light" : "☾ Dark"}
                  </button>
                ))}
              </div>

              <div className="relative mx-auto w-full max-w-[21rem]">
              <Sticker
                rot={-8}
                className="lab-bob absolute -left-8 top-6 z-20 hidden bg-[var(--accent-2)] text-white sm:inline-flex"
                style={{ ["--rot" as string]: "-8deg" } as CSSProperties}
              >
                زعمة؟
              </Sticker>
              <Sticker
                rot={6}
                className="lab-bob absolute -right-6 top-24 z-20 hidden bg-[var(--card)] sm:inline-flex [animation-delay:-2s]"
                style={{ ["--rot" as string]: "6deg" } as CSSProperties}
              >
                Kol chay ✓
              </Sticker>

              <motion.div
                initial={{ opacity: 0, scale: 0.92, rotate: -4 }}
                animate={{ opacity: 1, scale: 1, rotate: -2.5 }}
                whileHover={{ rotate: 0 }}
                transition={{ type: "spring", stiffness: 180, damping: 18 }}
                className="relative z-10 rounded-[2.6rem]"
              >
                <ChatPhone
                  mode={theme}
                  className="[&>div]:border-[3px] [&>div]:!border-[var(--fg)] [&>div]:shadow-[10px_10px_0_0_var(--fg)]"
                />
              </motion.div>

              <div className="absolute -bottom-8 -left-2 z-20 w-28 -rotate-6 rounded-2xl border-[3px] border-[var(--fg)] bg-[var(--accent-3)] p-2.5 shadow-[5px_5px_0_0_var(--fg)] sm:w-32">
                <p className="text-[9px] font-black uppercase tracking-[0.16em]">CONNECT</p>
                <p dir="ltr" className="mt-1 truncate font-mono text-[10px] font-bold">
                  c18eeb95…
                </p>
                <p className="mt-1 text-[8px] font-bold uppercase tracking-[0.12em] text-[var(--fg)]/60">
                  Code de session
                </p>
              </div>

              <span
                aria-hidden="true"
                className="absolute -right-10 bottom-10 h-16 w-16 rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent-3)]"
              />
              </div>
            </div>
          </div>
        </div>

        {/* Ribbon */}
        <div className="relative -mx-6 -rotate-[1.5deg] border-y-[3px] border-[var(--fg)] bg-[var(--fg)] py-3 text-[var(--bg)]">
          <Marquee duration={22}>
            {RIBBON.map((item) => (
              <span key={item} className="flex items-center gap-6 px-6">
                <span className="lab-display text-xl font-extrabold uppercase tracking-tight sm:text-2xl">
                  {item}
                </span>
                <span className="text-[var(--accent-3)]">✦</span>
              </span>
            ))}
          </Marquee>
        </div>
      </section>

      {/* ---------------- Capabilities ---------------- */}
      <CapabilitiesSection />

      {/* ---------------- Plans ---------------- */}
      <section id="formules" className="relative scroll-mt-24 py-20 sm:py-24">
        <div className="mx-auto w-full max-w-[1240px] px-5 sm:px-8">
          <div className="max-w-2xl">
            <Sticker rot={-2} className="bg-[var(--accent-3)]">
              Les formules
            </Sticker>
            <h2 className="lab-display mt-5 text-3xl font-extrabold leading-[0.98] sm:text-5xl">
              <PopWords text={PLANS_TITLE} />
            </h2>
            <p className="mt-4 max-w-xl text-base font-medium leading-relaxed text-[var(--fg)]/70">
              {PLANS_SUB}
            </p>
          </div>

          <div className="mt-12 grid gap-8 md:grid-cols-2">
            {plans.map((plan) => (
              <Reveal key={plan.id} delay={plan.id === "pro" ? 0.12 : 0} className="h-full">
                <PlanCard plan={plan} onOpenOffer={() => setOfferOpen(true)} />
              </Reveal>
            ))}
          </div>

          <p className="mt-8 max-w-3xl text-xs leading-relaxed text-[var(--fg)]/50">{PLAN_NOTE}</p>
        </div>
      </section>

      {/* ---------------- Credits ---------------- */}
      <CreditsSection />

      {/* ---------------- Comparison ---------------- */}
      <ComparisonSection />

      {/* ---------------- FAQ ---------------- */}
      <FaqSection />

      {/* ---------------- Ask AI ---------------- */}
      <AskAiSection />

      {/* ---------------- Gallery ---------------- */}
      <GallerySection images={data.gallery} />

      {/* ---------------- Footer ---------------- */}
      <footer className="relative overflow-hidden border-t-[3px] border-[var(--fg)] bg-[var(--bg-2)]">
        <div className="mx-auto w-full max-w-[1240px] px-5 py-14 sm:px-8">
          <div className="flex flex-col gap-10 sm:flex-row sm:items-start sm:justify-between">
            <div className="max-w-xs">
              <div className="flex items-center gap-3">
                <span className="lab-display flex h-9 w-9 -rotate-3 items-center justify-center rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] text-sm font-black text-white shadow-[3px_3px_0_0_var(--fg)]">
                  S
                </span>
                <span className="lab-display text-xl font-extrabold">Sahbi</span>
              </div>
              <p className="mt-4 text-sm font-medium leading-relaxed text-[var(--fg)]/70">
                {FOOTER_BLURB}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-10 text-sm">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--fg)]/45">
                  Légal
                </p>
                <ul className="mt-3 space-y-2 font-medium text-[var(--fg)]/70">
                  <li><a className="hover:text-[var(--accent)]" href="/confidentialite">Confidentialité</a></li>
                  <li><a className="hover:text-[var(--accent)]" href="/conditions">Conditions</a></li>
                  <li><a className="hover:text-[var(--accent)]" href="/securite">Sécurité</a></li>
                  <li><a className="hover:text-[var(--accent)]" href="/accessibilite">Accessibilité</a></li>
                  <li><a className="hover:text-[var(--accent)]" href="/docs">Docs</a></li>
                  <li><a className="hover:text-[var(--accent)]" href="/contact">Contact</a></li>
                </ul>
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--fg)]/45">
                  Contact
                </p>
                <p className="mt-3 font-medium text-[var(--fg)]/70">
                  Via WhatsApp{telegramHref ? " ou Telegram" : ""}.
                </p>
                <a
                  href={data.whatsappHref ?? "#formules"}
                  target={data.whatsappHref ? "_blank" : undefined}
                  rel={data.whatsappHref ? "noopener noreferrer" : undefined}
                  className="lab-underline mt-3 inline-block font-black text-[var(--accent)]"
                >
                  Écrire sur WhatsApp
                </a>
                {telegramHref ? (
                  <div>
                    <a
                      href={telegramHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="lab-underline mt-2 inline-block font-black text-[var(--accent)]"
                    >
                      Ouvrir sur Telegram
                    </a>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          {/* Big wordmark sits between the info columns and the copyright line.
              Real SVG (vector), so the outline stays crisp at any size. */}
          <div className="mt-12 border-t-2 border-[var(--fg)]/15 pt-10">
            <svg
              viewBox="0 0 760 200"
              role="img"
              aria-label="Sahbi"
              className="mx-auto block w-full select-none text-[var(--accent)]"
            >
              <text
                x="380"
                y="182"
                textAnchor="middle"
                className="lab-display"
                fontSize="190"
                fontWeight="800"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                letterSpacing="8"
              >
                SAHBI
              </text>
            </svg>
          </div>

          <div className="mt-10 flex flex-col gap-3 border-t-2 border-[var(--fg)]/20 pt-6 text-xs font-medium text-[var(--fg)]/50 sm:flex-row sm:items-start sm:justify-between">
            <p>{FOOTER_COPY}</p>
            <p className="max-w-md leading-relaxed sm:text-right">{FOOTER_DISCLAIMER}</p>
          </div>
        </div>
      </footer>

      {/* Rendered at the concept root so the dialog inherits the palette and
          stays viewport-fixed (the Pro card itself is rotated). */}
      <ProSoonDialog open={offerOpen} onClose={() => setOfferOpen(false)} />
    </div>
  );
}
