import { DEFAULT_PLAN_LIMITS } from "@/lib/contracts/domain";

interface PlanFeature {
  label: string;
  soon?: boolean;
}

const FREE_FEATURES: readonly PlanFeature[] = [
  { label: `${DEFAULT_PLAN_LIMITS.free} messages par jour` },
  { label: "Gestion des tâches" },
  { label: "Rappels" },
  { label: "Rédaction en dialecte tunisien, français, arabe et anglais" },
];

const PRO_FEATURES: readonly PlanFeature[] = [
  { label: "Tout ce qui est inclus dans Free" },
  { label: "Modèle de raisonnement plus poussé" },
  { label: "Limites quotidiennes plus élevées" },
  { label: "Intégrations Google Agenda et Gmail", soon: true },
];

function FeatureList({ features }: { features: readonly PlanFeature[] }) {
  return (
    <ul className="mt-7 space-y-3.5 text-sm leading-relaxed text-foreground">
      {features.map((feature) => (
        <li key={feature.label} className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="mt-[0.45rem] h-1.5 w-1.5 shrink-0 bg-accent"
          />
          <span className="flex flex-wrap items-center gap-2">
            {feature.label}
            {feature.soon ? (
              <span className="border border-accent/50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-accent">
                À venir
              </span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function PlanComparison() {
  return (
    <section
      id="formules"
      aria-labelledby="plans-title"
      className="scroll-mt-6 border-b border-border"
    >
      <div className="mx-auto w-full max-w-6xl px-5 py-16 sm:px-8 sm:py-20 lg:py-24">
        <div className="max-w-2xl">
          <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-accent">
            Les formules
          </p>
          <h2
            id="plans-title"
            className="mt-4 text-3xl font-black leading-tight tracking-tight text-foreground sm:text-4xl"
          >
            Commence avec Free. Passe Pro quand t’en as besoin.
          </h2>
          <p className="mt-4 max-w-xl text-base leading-relaxed text-muted">
            Deux formules, la même base : Sahbi sur WhatsApp, en dialecte tunisien, en français,
            en arabe et en anglais.
          </p>
        </div>

        <div className="mt-10 grid gap-5 md:grid-cols-2 lg:mt-12">
          <article
            aria-labelledby="plan-free-title"
            className="flex flex-col border border-border bg-surface p-6 sm:p-8"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
              <h3 id="plan-free-title" className="text-2xl font-black tracking-tight text-foreground">
                Free
              </h3>
              <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-faint">
                Pour commencer
              </span>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted">
              L’essentiel de Sahbi pour organiser ton quotidien et découvrir l’assistant.
            </p>
            <FeatureList features={FREE_FEATURES} />
            <p className="mt-auto border-t border-border pt-5 text-[10px] font-bold uppercase tracking-[0.16em] text-faint">
              Inclus avec ton numéro WhatsApp
            </p>
          </article>

          <article
            aria-labelledby="plan-pro-title"
            className="flex flex-col border border-accent bg-surface p-6 sm:p-8"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
              <h3 id="plan-pro-title" className="text-2xl font-black tracking-tight text-accent">
                Pro
              </h3>
              <span className="bg-accent px-2 py-1 text-[10px] font-black uppercase tracking-[0.16em] text-accent-foreground">
                Pour aller plus loin
              </span>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted">
              Plus de profondeur et de marge pour un usage intensif, perso comme pro.
            </p>
            <FeatureList features={PRO_FEATURES} />
            <p className="mt-auto border-t border-border pt-5 text-[10px] font-bold uppercase tracking-[0.16em] text-faint">
              Intégrations Google : à venir
            </p>
          </article>
        </div>

        <p className="mt-6 text-xs leading-relaxed text-faint">
          Les tarifs et les modalités d’abonnement seront annoncés au lancement. L’intégration
          Google Agenda / Gmail (OAuth) n’est pas encore disponible.
        </p>
      </div>
    </section>
  );
}
