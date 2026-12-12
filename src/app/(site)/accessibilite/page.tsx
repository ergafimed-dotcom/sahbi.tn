import type { Metadata } from "next";

import { SiteShell } from "@/components/site/SiteShell";

export const metadata: Metadata = {
  title: "Accessibilité | Sahbi",
  description:
    "Les mesures d’accessibilité du site Sahbi, les limites connues et comment signaler un problème.",
};

export default function AccessibilitePage() {
  return (
    <SiteShell
      kicker="Accessibilité"
      title="Utilisable par plus de monde."
      lead="Ce qui est en place, ce qui reste à améliorer, et comment nous le dire."
    >
      <div className="legal-prose">
        <p className="updated">Dernière mise à jour : 7 décembre 2026</p>

        <h2>Mesures en place</h2>
        <ul>
          <li>Structure HTML sémantique et titre principal unique par page.</li>
          <li>Navigation au clavier avec un lien d’évitement vers le contenu.</li>
          <li>Focus visible sur les éléments interactifs.</li>
          <li>Contrastes pensés pour le texte principal et les boutons.</li>
          <li>Respect de `prefers-reduced-motion` pour les animations.</li>
          <li>Textes redimensionnables sans mise en page cassée.</li>
          <li>Contenu français et messages en dialecte tunisien, avec direction RTL pour l’arabe.</li>
        </ul>

        <h2>Limites connues</h2>
        <ul>
          <li>Aucun audit d’accessibilité externe n’a encore été réalisé.</li>
          <li>Le widget de support flottant est récent et doit encore être testé avec lecteurs d’écran.</li>
          <li>Certains contenus longs (documents juridiques) peuvent demander plus d’effort de lecture.</li>
        </ul>

        <h2>Signaler un problème</h2>
        <p>
          Si une page est difficile à lire, à utiliser au clavier, ou ne fonctionne pas avec ton
          outil d’assistance, écris-nous depuis la <a href="/contact">page contact</a> en décrivant
          la page et ce qui bloque. On corrigera ce qu’on peut, et on te répondra.
        </p>
      </div>
    </SiteShell>
  );
}
