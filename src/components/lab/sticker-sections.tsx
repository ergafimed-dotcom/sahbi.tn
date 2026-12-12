import { Marquee, Reveal } from "@/components/lab/motion-kit";

/** Sections added to concept B: comparison + looping gallery. */

interface CompareRow {
  label: string;
  sahbi: string;
  instinct: string;
  muse: string;
  hyv: string;
  highlight?: boolean;
}

/**
 * Public positioning, December 2026. Instinct and Muse are paid products that
 * require self-hosting, a 3-person team and are restricted to Latin America and
 * the United States. Anything not documented is marked "Non documenté", never
 * guessed.
 */
const ROWS: readonly CompareRow[] = [
  {
    label: "Canal",
    sahbi: "WhatsApp",
    instinct: "App + appel",
    muse: "App Meta",
    hyv: "WhatsApp / Telegram",
  },
  {
    label: "Dialecte tunisien",
    sahbi: "Native",
    instinct: "Non documenté",
    muse: "Non documenté",
    hyv: "Non documenté",
  },
  {
    label: "Langues",
    sahbi: "Dialecte tunisien / FR / AR / EN",
    instinct: "EN principal",
    muse: "EN principal",
    hyv: "EN principal",
  },
  {
    label: "Appels téléphoniques",
    sahbi: "Non",
    instinct: "Oui",
    muse: "Non documenté",
    hyv: "Oui",
  },
  {
    label: "Agir dans tes apps",
    sahbi: "Pro, bientôt",
    instinct: "Oui",
    muse: "Oui",
    hyv: "Oui",
  },
  {
    label: "Agenda & e-mails",
    sahbi: "Bientôt",
    instinct: "Oui",
    muse: "Oui",
    hyv: "Oui (rédaction)",
  },
  {
    label: "Achats & réservations",
    sahbi: "Non",
    instinct: "Oui",
    muse: "Oui",
    hyv: "Oui",
  },
  {
    label: "Hébergement",
    sahbi: "Aucun",
    instinct: "Requis",
    muse: "Requis",
    hyv: "Non documenté",
  },
  {
    label: "Équipe",
    sahbi: "1 personne",
    instinct: "3 personnes",
    muse: "3 personnes",
    hyv: "Non documenté",
  },
  {
    label: "Zones autorisées",
    sahbi: "Tunisie · Maghreb",
    instinct: "Amérique latine + États-Unis",
    muse: "Amérique latine + États-Unis",
    hyv: "Non documenté",
  },
  {
    label: "Tarif",
    sahbi: "Gratuit · 200 crédits",
    instinct: "Payant",
    muse: "Payant",
    hyv: "Sur invitation",
  },
] as const;

const COMPETITORS = [
  { key: "instinct", name: "Instinct", note: "instinct.com" },
  { key: "muse", name: "Muse AI", note: "Meta · muse.ai" },
  { key: "hyv", name: "Hyv", note: "hyv.me" },
] as const;

const STRENGTHS = [
  {
    title: "Rapide",
    text: "Une réponse en quelques secondes, directement dans la conversation.",
    icon: "⚡",
    bg: "var(--note-2)",
  },
  {
    title: "Dialecte tunisien",
    text: "Il comprend le dialecte tunisien, le français, l’arabe et l’anglais | et répond pareil.",
    icon: "✎",
    bg: "var(--note-3)",
  },
  {
    title: "Ton travail",
    text: "Tâches, e-mails, rédaction, relances : il suit tes dossiers avec toi.",
    icon: "✦",
    bg: "var(--note-1)",
  },
  {
    title: "Ton quotidien",
    text: "Recherche, rappels et programme du jour reliés à ton agenda.",
    icon: "◎",
    bg: "var(--card)",
  },
] as const;

const INTEGRATIONS = [
  "WhatsApp",
  "Gmail",
  "Google Agenda",
  "Google Drive",
  "Google Docs",
  "Notion",
  "Slack",
  "Zoom",
  "GitHub",
  "Jira",
  "Trello",
  "Stripe",
  "Todoist",
  "Outlook",
  "Apple Notes",
  "Partiful",
] as const;

function cell(value: string): string {
  if (
    value === "Oui" ||
    value === "Native" ||
    value === "WhatsApp" ||
    value === "Aucun" ||
    value === "Gratuit · 200 crédits"
  ) {
    return "font-black";
  }
  if (value === "Non documenté") return "text-[var(--fg)]/45";
  return "";
}

export function ComparisonSection() {
  return (
    <section className="relative border-t-[3px] border-[var(--fg)] py-20 sm:py-24">
      <div className="mx-auto w-full max-w-[1240px] px-5 sm:px-8">
        <div className="max-w-2xl">
          <span className="inline-flex rotate-[-2deg] items-center gap-1.5 rounded-full border-2 border-[var(--fg)] bg-[var(--accent-2)] px-3 py-1.5 text-[10px] font-black uppercase tracking-[0.1em] text-white shadow-[3px_3px_0_0_var(--fg)]">
            Le match
          </span>
          <h2 className="lab-display mt-5 text-3xl font-extrabold leading-[0.98] sm:text-5xl">
            Sahbi face aux autres assistants.
          </h2>
          <p className="mt-4 max-w-xl text-base font-medium leading-relaxed text-[var(--fg)]/70">
            Même besoin, différentes approches. Voilà où Sahbi se distingue.
          </p>
        </div>

        {/* What Sahbi is best at */}
        <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {STRENGTHS.map((item, index) => (
            <Reveal key={item.title} delay={index * 0.06} className="h-full">
              <li
                className="flex h-full flex-col rounded-2xl border-[3px] border-[var(--fg)] p-5 shadow-[6px_6px_0_0_var(--fg)] transition duration-300 hover:-translate-y-1.5 hover:rotate-[-0.6deg] hover:shadow-[9px_9px_0_0_var(--fg)]"
                style={{ background: item.bg }}
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-[var(--fg)] bg-[var(--card)] text-lg">
                  {item.icon}
                </span>
                <h3 className="lab-display mt-4 text-xl font-extrabold">{item.title}</h3>
                <p className="mt-2 text-sm font-medium leading-relaxed text-[var(--fg)]/70">
                  {item.text}
                </p>
              </li>
            </Reveal>
          ))}
        </ul>

        <Reveal className="mt-12">
          <div className="overflow-x-auto rounded-[1.75rem] border-[3px] border-[var(--fg)] bg-[var(--card)] shadow-[8px_8px_0_0_var(--fg)]">
            <div className="min-w-[760px]">
              {/* Header */}
              <div className="grid grid-cols-[minmax(0,1.3fr)_repeat(4,minmax(0,1fr))] border-b-[3px] border-[var(--fg)] text-sm">
                <div className="flex items-end px-5 py-4 text-[10px] font-black uppercase tracking-[0.18em] text-[var(--fg)]/45">
                  Fonction
                </div>
                <div className="bg-[var(--accent)] px-4 py-4 text-white">
                  <p className="lab-display text-xl font-extrabold leading-none">Sahbi</p>
                  <p className="mt-1.5 text-[9px] font-black uppercase tracking-[0.12em] text-white/75">
                    Sur WhatsApp
                  </p>
                </div>
                {COMPETITORS.map((c) => (
                  <div key={c.key} className="border-l-2 border-[var(--fg)]/10 px-4 py-4">
                    <p className="lab-display text-xl font-extrabold leading-none">{c.name}</p>
                    <p className="mt-1.5 text-[9px] font-bold uppercase tracking-[0.1em] text-[var(--fg)]/40">
                      {c.note}
                    </p>
                  </div>
                ))}
              </div>

              {ROWS.map((row, index) => (
                <div
                  key={row.label}
                  className={`grid grid-cols-[minmax(0,1.3fr)_repeat(4,minmax(0,1fr))] text-sm transition-colors hover:bg-[var(--accent)]/5 ${
                    index < ROWS.length - 1 ? "border-b-2 border-[var(--fg)]/10" : ""
                  }`}
                >
                  <div className="px-5 py-4 font-bold text-[var(--fg)]/70">{row.label}</div>
                  <div className="bg-[var(--accent)]/10 px-4 py-4 font-bold text-[var(--fg)]">
                    {row.sahbi}
                  </div>
                  {COMPETITORS.map((c) => (
                    <div
                      key={c.key}
                      className={`border-l-2 border-[var(--fg)]/10 px-4 py-4 ${cell(row[c.key])} ${
                        row[c.key] === "Non documenté" ? "text-[var(--fg)]/45" : "text-[var(--fg)]/80"
                      }`}
                    >
                      {row[c.key]}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
          <p className="mt-4 max-w-3xl text-xs leading-relaxed text-[var(--fg)]/50">
            Comparaison indicative, décembre 2026. Sources publiques : instinct.com, muse.ai /
            ai.meta.com et hyv.me. « Non documenté » veut dire que l’information n’est pas publiée
            clairement, pas qu’elle est absente. Sahbi est gratuit pendant la période d’essai :
            200 crédits à l’ouverture, soit environ 2 millions de tokens.
          </p>
        </Reveal>

        {/* Pro integrations */}
        <Reveal className="mt-14">
          <div className="rounded-[1.75rem] border-[3px] border-[var(--fg)] bg-[var(--card)] p-6 shadow-[8px_8px_0_0_var(--fg)] sm:p-8">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <span className="inline-flex rotate-[1.5deg] items-center gap-1.5 rounded-full border-2 border-[var(--fg)] bg-[var(--accent)] px-3 py-1 text-[9px] font-black uppercase tracking-[0.12em] text-white">
                  Pro
                </span>
                <h3 className="lab-display mt-3 text-2xl font-extrabold sm:text-3xl">
                  Connecte Sahbi à tes apps.
                </h3>
              </div>
              <p className="max-w-sm text-xs leading-relaxed text-[var(--fg)]/55">
                Dans la version Pro, Sahbi lit et agit dans les outils que tu utilises déjà.
              </p>
            </div>

            <ul className="mt-6 flex flex-wrap gap-2.5">
              {INTEGRATIONS.map((name, index) => (
                <li
                  key={name}
                  className="lab-pop inline-flex items-center gap-2 rounded-full border-2 border-[var(--fg)] bg-[var(--bg)] px-3.5 py-2 text-[11px] font-bold hover:border-[var(--accent)]"
                  style={{ transform: `rotate(${index % 3 === 0 ? -0.8 : index % 3 === 1 ? 0.6 : 0}deg)` }}
                >
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 rounded-full"
                    style={{
                      background:
                        index % 4 === 0
                          ? "var(--accent)"
                          : index % 4 === 1
                            ? "var(--accent-2)"
                            : index % 4 === 2
                              ? "var(--accent-3)"
                              : "var(--fg)",
                    }}
                  />
                  {name}
                </li>
              ))}
              <li className="inline-flex items-center gap-2 rounded-full border-2 border-dashed border-[var(--fg)]/50 px-3.5 py-2 text-[11px] font-bold text-[var(--fg)]/60">
                ⚙ API et intégrations
              </li>
            </ul>

            <p className="mt-4 text-[11px] leading-relaxed text-[var(--fg)]/50">
              Les connexions dépendent des accès de chaque service (OAuth / API) et seront activées
              progressivement.
            </p>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

const CAPTIONS: readonly string[] = [
  "Le parc avec ton enfant",
  "Pique-nique sans organiser",
  "Respirer en nature",
  "Cuisiner tranquille",
  "Café encore chaud",
  "Un chapitre de plus",
  "L’après-midi tranquille",
  "Promenade au coucher du soleil",
  "Arroser les plantes",
  "Yoga au jardin",
  "Dessiner avec ton enfant",
  "Balade à vélo en famille",
];

const STICKER_COLORS = ["var(--note-1)", "var(--note-2)", "var(--note-3)"] as const;

function GalleryItem({
  src,
  caption,
  index,
}: {
  src: string;
  caption: string;
  index: number;
}) {
  const rotation = [-1.4, 1.1, -0.8, 1.5, -1.1, 1.3][index % 6] ?? 0;
  const bg = STICKER_COLORS[index % STICKER_COLORS.length] ?? STICKER_COLORS[0];

  return (
    <figure
      className="lab-pop mx-3 w-[15rem] shrink-0 rounded-2xl border-[3px] border-[var(--fg)] bg-[var(--card)] p-2 pb-0 shadow-[5px_5px_0_0_var(--fg)] sm:w-[19rem]"
      style={{ transform: `rotate(${rotation}deg)` }}
    >
      <div className="relative aspect-[4/3] overflow-hidden rounded-xl border-2 border-[var(--fg)]">
        {/* Local SVG/bitmap illustrations; next/image cannot optimize SVGs. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={caption} loading="lazy" className="h-full w-full object-cover" />
      </div>
      <figcaption
        className="mx-auto -mb-3 mt-2 flex w-fit items-center gap-1.5 rounded-full border-2 border-[var(--fg)] px-3 py-1 text-[9px] font-black uppercase tracking-[0.08em]"
        style={{ background: bg }}
      >
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--fg)]" />
        {caption}
      </figcaption>
    </figure>
  );
}

export function GallerySection({ images }: { images: readonly string[] }) {
  const rowA = images.slice(0, Math.ceil(images.length / 2));
  const rowB = images.slice(Math.ceil(images.length / 2));

  return (
    <section className="relative overflow-hidden border-t-[3px] border-[var(--fg)] bg-[var(--bg-2)] py-20 sm:py-24">
      <div className="mx-auto w-full max-w-[1240px] px-5 sm:px-8">
        <div className="max-w-2xl">
          <span className="inline-flex rotate-[1.5deg] items-center gap-1.5 rounded-full border-2 border-[var(--fg)] bg-[var(--card)] px-3 py-1.5 text-[10px] font-black uppercase tracking-[0.1em] shadow-[3px_3px_0_0_var(--fg)]">
            En boucle · 12 images
          </span>
          <h2 className="lab-display mt-5 text-3xl font-extrabold leading-[0.98] sm:text-5xl">
            Pendant que Sahbi travaille, toi tu vis.
          </h2>
          <p className="mt-4 max-w-xl text-base font-medium leading-relaxed text-[var(--fg)]/70">
            Publier, répondre aux e-mails, envoyer, acheter : le téléphone s’en occupe. Toi, tu
            profites de ta journée.
          </p>
        </div>
      </div>

      {images.length === 0 ? null : (
        <div className="mt-12 space-y-8">
          <Marquee duration={52} className="py-4">
            {rowA.map((src, index) => (
              <GalleryItem key={`${src}-a`} src={src} caption={CAPTIONS[index] ?? "Sahbi"} index={index} />
            ))}
          </Marquee>
          <Marquee duration={58} reverse className="py-4">
            {rowB.map((src, index) => (
              <GalleryItem
                key={`${src}-b`}
                src={src}
                caption={CAPTIONS[rowA.length + index] ?? "Sahbi"}
                index={rowA.length + index}
              />
            ))}
          </Marquee>
        </div>
      )}

      <p className="mx-auto mt-10 w-full max-w-[1240px] px-5 text-xs leading-relaxed text-[var(--fg)]/50 sm:px-8">
        Illustrations générées pour la maquette.
      </p>
    </section>
  );
}
