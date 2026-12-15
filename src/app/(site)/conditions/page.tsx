import type { Metadata } from "next";

import { SiteShell } from "@/components/site/SiteShell";

export const metadata: Metadata = {
  title: "Conditions | Sahbi",
  description:
    "Les règles d’utilisation de Sahbi : compte, code de session, crédits, usage acceptable et responsabilités.",
};

export default function ConditionsPage() {
  return (
    <SiteShell
      kicker="Conditions"
      title="Les règles du jeu."
      lead="Ce que tu peux attendre de Sahbi, et ce qu’on attend de toi."
    >
      <div className="legal-prose">
        <p className="updated">Dernière mise à jour : 7 décembre 2026</p>

        <h2>Le service</h2>
        <p>
          Sahbi est un assistant IA qui fonctionne sur WhatsApp, avec un site pour consulter ton
          compte. Il est édité par <strong>Sahbi de FX</strong>, une offre de{" "}
          <strong>FX production audiovisuelle</strong>, en Tunisie. En l’utilisant, tu acceptes ces
          conditions.
        </p>

        <h2>Compte et code de session</h2>
        <ul>
          <li>
            Chaque nouvelle conversation WhatsApp reçoit un code <strong>CONNECT</strong> unique.
            C’est ton identifiant de compte.
          </li>
          <li>
            Tu es responsable de la confidentialité de ton code. Si quelqu’un l’a, il peut ouvrir
            ton compte et utiliser ton solde.
          </li>
          <li>
            Tu peux lier plusieurs codes au même compte depuis la page Mon compte. Chaque code doit
            rester privé.
          </li>
          <li>Ne partage jamais ton code avec une personne qui prétend être le support.</li>
        </ul>

        <h2>Crédits</h2>
        <ul>
          <li>
            <strong>200 crédits offerts</strong> à l’ouverture d’un compte.
          </li>
          <li>
            <strong>+35 crédits</strong> quand une identité est liée au compte, réservé aux plans Pro
            et Studio Pro.
          </li>
          <li>
            <strong>+25 crédits</strong> quand un ami ouvre son compte avec ton code d’invitation
            et vérifie son WhatsApp, 4 amis maximum (300 crédits offerts au total).
          </li>
          <li>
            <strong>Recharge :</strong> des packs de crédits sont proposés sur la page Tarifs, 10 TND
            maximum par pack.
          </li>
          <li>
            <strong>Consommation :</strong> les crédits sont comptés selon la taille et la
            complexité de chaque demande : une question rapide coûte très peu, une analyse de
            document ou la construction d’une page coûte plus. Il n’y a pas de limite quotidienne.
          </li>
          <li>
            Les crédits servent uniquement au service. Ils n’ont pas de valeur monétaire et ne sont
            pas échangeables contre de l’argent.
          </li>
        </ul>

        <h2>Usage acceptable</h2>
        <p>Tu t’engages à ne pas utiliser Sahbi pour :</p>
        <ul>
          <li>une activité illégale, une fraude ou une usurpation d’identité ;</li>
          <li>du spam, du harcèlement, des menaces ou de la désinformation ;</li>
          <li>contourner les limites de crédits ou les mécanismes de sécurité ;</li>
          <li>attaquer, sonder ou surcharger le service ;</li>
          <li>extraire massivement des données ou revendre l’accès sans accord.</li>
        </ul>

        <h2>Contenu et responsabilité</h2>
        <ul>
          <li>
            Sahbi est une IA : ses réponses peuvent être fausses ou incomplètes. Vérifie toujours
            les informations importantes, surtout en matière de santé, de droit ou d’argent.
          </li>
          <li>
            Tu restes responsable de ce que tu envoies et de ce que tu fais des réponses.
          </li>
          <li>
            Le service est fourni « en l’état », sans garantie de disponibilité continue ni de
            résultat précis.
          </li>
        </ul>

        <h2>Propriété</h2>
        <p>
          Le nom Sahbi, le logo et le site appartiennent à FX production audiovisuelle. Tes propres
          contenus restent tes contenus.
        </p>

        <h2>Suspension</h2>
        <p>
          Un abus de ces règles peut entraîner la suspension de l’accès ou du solde concerné, après
          avertissement sauf en cas d’urgence ou d’activité clairement illégale.
        </p>

        <h2>Données</h2>
        <p>
          Le traitement des données est décrit dans la{" "}
          <a href="/confidentialite">politique de confidentialité</a>.
        </p>

        <h2>Changements</h2>
        <p>
          Ces conditions peuvent évoluer avec le service. La date en haut indique la dernière
          version ; les changements importants seront annoncés sur le site ou dans la conversation.
        </p>

        <h2>Droit applicable</h2>
        <p>
          Ces conditions sont soumises au droit tunisien. Les coordonnées légales complètes de
          l’éditeur seront publiées avant le lancement officiel.
        </p>

        <p className="note">
          Document de travail : ce texte doit être relu par un juriste avant la mise en ligne
          officielle, et complété avec les coordonnées légales de l’éditeur.
        </p>
      </div>
    </SiteShell>
  );
}
