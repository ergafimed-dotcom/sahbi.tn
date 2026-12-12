import Link from "next/link";
import type { CSSProperties } from "react";
import QRCode from "qrcode";
import { PhoneCta } from "@/components/landing/PhoneCta";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { buildConnectLink } from "@/lib/connect";
import { getPublicEnv } from "@/lib/env/public";

const GRID_BACKDROP: CSSProperties = {
  backgroundImage:
    "linear-gradient(to right, var(--color-line) 1px, transparent 1px), linear-gradient(to bottom, var(--color-line) 1px, transparent 1px)",
  backgroundSize: "56px 56px",
  maskImage: "radial-gradient(ellipse at top, black 25%, transparent 75%)",
  WebkitMaskImage: "radial-gradient(ellipse at top, black 25%, transparent 75%)",
};

export async function Hero() {
  const { whatsappNumber } = getPublicEnv();
  const qrSvg = whatsappNumber
    ? await QRCode.toString(buildConnectLink(whatsappNumber), {
        type: "svg",
        margin: 1,
        width: 200,
        color: { dark: "#16120e", light: "#ffffff" },
      })
    : null;

  return (
    <section aria-labelledby="hero-title" className="relative overflow-hidden border-b border-border">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-50"
        style={GRID_BACKDROP}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 right-[-10%] h-72 w-72 bg-accent/10 blur-3xl"
      />

      <div className="relative mx-auto flex w-full max-w-6xl flex-col px-5 pb-14 pt-5 sm:px-8 sm:pb-20 lg:pb-24">
        <header className="flex items-center justify-between gap-6">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center gap-3 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
          >
            <span
              aria-hidden="true"
              className="flex h-9 w-9 items-center justify-center bg-accent text-lg font-black text-accent-foreground"
            >
              S
            </span>
            <span className="flex flex-col leading-none">
              <span className="text-lg font-black tracking-tight text-foreground">Sahbi</span>
              <span className="mt-1 text-[10px] uppercase tracking-[0.26em] text-muted">
                sahbi.tn
              </span>
            </span>
          </Link>
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-2 border border-border px-3 py-2 text-[10px] uppercase tracking-[0.2em] text-muted sm:inline-flex">
              <span aria-hidden="true" className="h-1.5 w-1.5 bg-accent" />
              Assistant IA · WhatsApp
            </span>
            <ThemeToggle />
          </div>
        </header>

        <div className="mt-12 grid items-center gap-12 sm:mt-16 lg:mt-20 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-16">
          <div>
            <p className="flex items-center gap-3 text-[11px] font-bold uppercase tracking-[0.24em] text-accent">
              <span aria-hidden="true" className="h-px w-8 bg-accent" />
              DIALECTE TUNISIEN · دارجة تونسية
            </p>

            <h1
              id="hero-title"
              className="mt-5 text-[2.6rem] font-black leading-[1.02] tracking-tight text-foreground sm:text-6xl"
            >
              Ton assistant IA tunisien, <span className="text-accent">sur WhatsApp</span>.
            </h1>

            <p className="mt-5 max-w-xl text-base leading-relaxed text-muted sm:text-lg">
              Perso ou pro : Sahbi t’aide en dialecte tunisien, en français, en arabe et en
              anglais. Tâches, rappels, rédaction | kol chay fi WhatsApp, bla application jdida.
            </p>

            <div className="mt-8 max-w-xl">
              <PhoneCta qrSvg={qrSvg} />
            </div>

            <a
              href="#formules"
              className="mt-5 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-muted underline decoration-border-strong underline-offset-4 transition-colors hover:text-accent hover:decoration-accent focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
            >
              Voir les formules
              <span aria-hidden="true">↓</span>
            </a>
          </div>

          <div
            aria-hidden="true"
            className="relative mx-auto w-full max-w-sm border border-border bg-surface/80"
          >
            <div className="absolute inset-0 opacity-60" style={GRID_BACKDROP} />
            <div className="absolute -right-10 -top-10 h-40 w-40 bg-accent/10 blur-2xl" />

            <div className="relative flex aspect-[4/5] flex-col justify-between p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[10px] uppercase tracking-[0.3em] text-faint">
                  sahbi.tn
                </span>
                <span className="inline-flex shrink-0 items-center gap-2 border border-border px-2 py-1 text-[9px] font-bold uppercase tracking-[0.16em] text-muted">
                  <span aria-hidden="true" className="h-1.5 w-1.5 bg-accent" />
                  Gen Z · Tunisia
                </span>
              </div>

              <div>
                <p dir="rtl" lang="ar" className="text-7xl font-black leading-none text-accent">
                  صاحبي
                </p>
                <p className="mt-4 text-[11px] uppercase tracking-[0.28em] text-muted">
                  Sahbi · Assistant IA
                </p>
              </div>

              <div>
                <div className="h-px w-full bg-accent" />
                <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[9px] uppercase tracking-[0.14em] text-muted sm:text-[10px]">
                  <span>Dialecte tunisien</span>
                  <span>Français</span>
                  <span>Arabe</span>
                  <span>Anglais</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
