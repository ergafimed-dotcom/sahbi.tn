import type { Metadata } from "next";

import { SiteShell } from "@/components/site/SiteShell";

export const metadata: Metadata = {
  title: "Confidentialité | Sahbi",
  description:
    "Quelles données Sahbi traite, pourquoi, combien de temps, et comment demander leur suppression.",
};

export default function ConfidentialitePage() {
  return (
    <SiteShell
      kicker="Confidentialité"
      title="Tes données, tes règles."
      lead="Ce que Sahbi garde, pourquoi, et comment demander la suppression."
    >
      <div className="legal-prose">
        <p className="updated">Dernière mise à jour : 7 décembre 2026</p>

        <h2>Qui traite tes données</h2>
        <p>
          Le service <strong>Sahbi</strong> est édité par <strong>Sahbi de FX</strong>, une offre de{" "}
          <strong>FX production audiovisuelle</strong>, en Tunisie. Pour toute question ou demande,
          écris-nous sur WhatsApp depuis la <a href="/contact">page contact</a>.
        </p>

        <h2>Ce qu’on traite</h2>
        <ul>
          <li>
            <strong>Ton numéro WhatsApp et tes messages</strong>, pour te répondre et garder le fil
            de la conversation.
          </li>
          <li>
            <strong>Ton code de session CONNECT</strong> et les codes liés au même compte, pour
            ouvrir ton espace sur le site.
          </li>
          <li>
            <strong>Ton solde de crédits</strong>, l’historique des mouvements, le nombre de messages
            consommés et le nombre d’échanges.
          </li>
          <li>
            <strong>Des informations techniques minimales</strong> (erreurs, version, sécurité),
            sans contenu sensible dans les journaux.
          </li>
        </ul>

        <h2>Pourquoi on les traite</h2>
        <ul>
          <li>Fournir le service et générer des réponses utiles.</li>
          <li>Gérer les crédits, les comptes liés et les invitations.</li>
          <li>Assurer la sécurité et prévenir les abus.</li>
        </ul>

        <h2>Où ça passe</h2>
        <ul>
          <li>
            <strong>Base de données :</strong> une base hébergée et sécurisée. L’accès depuis le
            site se fait uniquement côté serveur, jamais depuis ton navigateur.
          </li>
          <li>
            <strong>Génération des réponses :</strong> un modèle d’IA partenaire, via son API. Ton
            message est envoyé au modèle le temps de produire la réponse, selon la politique du
            fournisseur.
          </li>
          <li>
            <strong>WhatsApp :</strong> la messagerie que tu utilises pour parler à Sahbi. Son usage
            est régi par ses propres conditions.
          </li>
        </ul>

        <h2>Combien de temps</h2>
        <ul>
          <li>Les messages servent au contexte de la conversation, jusqu’à suppression.</li>
          <li>Le compte, les crédits et l’historique restent tant que le compte est actif.</li>
          <li>
            Tu peux demander la suppression de ton compte et de tes données depuis la{" "}
            <a href="/contact">page contact</a>, sous réserve des obligations légales de
            conservation.
          </li>
        </ul>

        <h2>Ce qu’on ne fait pas</h2>
        <ul>
          <li>On ne vend pas tes données.</li>
          <li>On n’utilise pas de traceurs publicitaires sur le site.</li>
          <li>
            On ne partage rien avec des tiers en dehors des prestataires techniques nécessaires au
            service (hébergement, base de données, modèle, messagerie).
          </li>
        </ul>

        <h2>Dans ton navigateur</h2>
        <p>
          Le site garde ton code de session et ta préférence de thème dans le stockage local du
          navigateur. Ce ne sont pas des cookies publicitaires, et tu peux les effacer à tout moment.
        </p>

        <h2>Tes droits</h2>
        <p>
          Tu peux demander l’accès à tes données, leur correction ou leur suppression. Écris-nous sur
          WhatsApp et explique simplement ce que tu veux. On peut te demander de prouver que le
          compte est bien le tien.
        </p>

        <h2>Sécurité</h2>
        <p>
          On protège l’accès par des règles au niveau de la base et des secrets gardés côté serveur.
          Les détails et les limites connues sont sur la <a href="/securite">page sécurité</a>.
        </p>

        <h2>Âge</h2>
        <p>
          Le service n’est pas fait pour de jeunes enfants. L’âge minimum légal sera précisé avant
          le lancement public.
        </p>

        <h2>Changements</h2>
        <p>
          Si cette page change, la date en haut change aussi. Pour une modification importante, on
          te le dira dans la conversation.
        </p>

        <p className="note">
          Document de travail : ce texte doit être relu par un juriste avant la mise en ligne
          officielle, et complété avec les coordonnées légales de l’éditeur.
        </p>
      </div>
    </SiteShell>
  );
}
