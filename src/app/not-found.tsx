import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col items-center justify-center gap-6 px-5 text-center">
      <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-accent">404</p>
      <h1 className="text-4xl font-black tracking-tight text-foreground sm:text-6xl">
        Hors du chemin.
      </h1>
      <p className="max-w-md text-base leading-relaxed text-muted">
        Cette page n’existe pas ou a bougé. Retourne à l’accueil, ou demande à Sahbi app en bas de
        page.
      </p>
      <Link
        href="/"
        className="bg-accent px-6 py-3 text-sm font-black uppercase tracking-[0.1em] text-accent-foreground"
      >
        Retour à l’accueil
      </Link>
    </main>
  );
}
