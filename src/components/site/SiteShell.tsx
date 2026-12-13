import Link from "next/link";
import type { ReactNode } from "react";

const NAV = [
  { href: "/tarifs", label: "Tarifs" },
  { href: "/inviter", label: "Inviter" },
  { href: "/docs", label: "Docs" },
  { href: "/securite", label: "Sécurité" },
  { href: "/contact", label: "Contact" },
] as const;

const LEGAL = [
  { href: "/confidentialite", label: "Confidentialité" },
  { href: "/conditions", label: "Conditions" },
  { href: "/securite", label: "Sécurité" },
  { href: "/accessibilite", label: "Accessibilité" },
  { href: "/docs", label: "Docs" },
  { href: "/contact", label: "Contact" },
] as const;

/** Shared shell for the public content pages (legal, docs, contact). */
export function SiteShell({
  kicker,
  title,
  lead,
  children,
}: {
  kicker?: string;
  title: string;
  lead?: string;
  children: ReactNode;
}) {
  return (
    <div className="lab-b min-h-dvh bg-[var(--bg)] text-[var(--fg)]">
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:fixed focus:right-3 focus:top-3 focus:z-50 focus:rounded-full focus:border-[3px] focus:border-[var(--fg)] focus:bg-[var(--card)] focus:px-4 focus:py-2 focus:text-xs focus:font-black"
      >
        Aller au contenu
      </a>

      <header className="border-b-[3px] border-[var(--fg)] bg-[var(--bg)]">
        <div className="mx-auto flex w-full max-w-[1100px] flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-8">
          <Link href="/" className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="lab-display flex h-10 w-10 -rotate-3 items-center justify-center rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] text-lg font-black text-white shadow-[3px_3px_0_0_var(--fg)]"
            >
              S
            </span>
            <span className="lab-display text-xl font-extrabold">Sahbi</span>
          </Link>
          <nav aria-label="Navigation principale" className="flex flex-wrap items-center gap-1">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-full px-3 py-2 text-[11px] font-black uppercase tracking-[0.1em] transition hover:bg-[var(--card)]"
              >
                {item.label}
              </Link>
            ))}
            <Link
              href="/compte"
              className="ml-1 rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-4 py-2 text-[11px] font-black uppercase tracking-[0.1em] text-white shadow-[3px_3px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
            >
              Mon compte
            </Link>
          </nav>
        </div>
      </header>

      <main id="contenu" tabIndex={-1}>
        <section className="border-b-[3px] border-[var(--fg)] bg-[var(--bg-2)]">
          <div className="mx-auto w-full max-w-[1100px] px-5 py-12 sm:px-8 sm:py-16">
            {kicker ? (
              <p className="text-[11px] font-black uppercase tracking-[0.22em] text-[var(--accent)]">
                {kicker}
              </p>
            ) : null}
            <h1 className="lab-display mt-3 text-4xl font-extrabold leading-[0.98] sm:text-5xl">
              {title}
            </h1>
            {lead ? (
              <p className="mt-4 max-w-2xl text-base font-medium leading-relaxed text-[var(--fg)]/70">
                {lead}
              </p>
            ) : null}
          </div>
        </section>

        <section className="mx-auto w-full max-w-[900px] px-5 py-12 sm:px-8 sm:py-16">
          {children}
        </section>
      </main>

      <footer className="border-t-[3px] border-[var(--fg)] bg-[var(--bg-2)]">
        <div className="mx-auto w-full max-w-[1100px] px-5 py-10 sm:px-8">
          <div className="flex flex-wrap gap-x-8 gap-y-3 text-xs font-black">
            {LEGAL.map((item) => (
              <Link key={item.href} href={item.href} className="hover:text-[var(--accent)]">
                {item.label}
              </Link>
            ))}
          </div>
          <p className="mt-5 text-xs font-medium text-[var(--fg)]/50">
            Sahbi by FXprodart © 2026
          </p>
        </div>
      </footer>
    </div>
  );
}
