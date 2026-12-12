import Link from "next/link";

export function Footer() {
  return (
    <footer>
      <div className="mx-auto w-full max-w-6xl px-5 py-10 sm:px-8 sm:py-12">
        <div className="flex flex-col gap-10 sm:flex-row sm:justify-between">
          <div className="max-w-xs">
            <Link
              href="/"
              className="inline-flex min-h-11 items-center gap-3 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
            >
              <span
                aria-hidden="true"
                className="flex h-8 w-8 items-center justify-center bg-accent text-sm font-black text-accent-foreground"
              >
                S
              </span>
              <span className="text-lg font-black tracking-tight text-foreground">Sahbi</span>
            </Link>
            <p className="mt-3 text-sm leading-relaxed text-muted">
              Ton assistant personnel et professionnel sur WhatsApp. Conçu en Tunisie, pour la
              Tunisie et le Maghreb.
            </p>
          </div>

          <div className="flex flex-col gap-6 text-sm">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-faint">
                Légal
              </p>
              <ul className="mt-3 space-y-2 text-muted">
                <li>
                  Politique de confidentialité{" "}
                  <span className="text-faint">(à venir)</span>
                </li>
                <li>
                  Conditions d’utilisation <span className="text-faint">(à venir)</span>
                </li>
              </ul>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-faint">
                Contact
              </p>
              <p className="mt-3 text-muted">Via WhatsApp, une fois le numéro publié.</p>
            </div>
          </div>
        </div>

        <div className="mt-10 flex flex-col gap-3 border-t border-border pt-6 text-xs text-faint sm:flex-row sm:items-center sm:justify-between">
          <p className="flex flex-wrap items-center gap-3">
            <span>Sahbi by FXprodart © 2026</span>
          </p>
          <p className="max-w-md sm:text-right">
            Sahbi est un assistant IA : ses réponses peuvent contenir des erreurs. Vérifie les
            informations importantes.
          </p>
        </div>
      </div>
    </footer>
  );
}
