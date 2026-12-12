import type { Metadata } from "next";

import { SiteShell } from "@/components/site/SiteShell";

export const metadata: Metadata = {
  title: "Sécurité | Sahbi",
  description:
    "Ce qui est en place pour protéger ton compte Sahbi, ce qu’on ne prétend pas encore, et comment signaler un problème.",
};

export default function SecuritePage() {
  return (
    <SiteShell
      kicker="Sécurité"
      title="La sécurité, sans promesses en l’air."
      lead="Ce qu’on protège, ce qu’on ne prétend pas encore, et quoi faire en cas de doute."
    >
      <div className="legal-prose">
        <p className="updated">Dernière mise à jour : 7 décembre 2026</p>

        <h2>Ce qui est en place</h2>
        <ul>
          <li>
            <strong>Secrets côté serveur uniquement :</strong> les clés du service ne sont jamais
            envoyées au navigateur.
          </li>
          <li>
            <strong>Base protégée :</strong> isolation par lignes (RLS) activée sur les tables,
            et aucun accès direct depuis le client.
          </li>
          <li>
            <strong>Comptes séparés :</strong> chaque code de session n’ouvre que le compte
            auquel il est rattaché, et un code ne révèle pas les autres.
          </li>
          <li>
            <strong>Journaux prudents :</strong> les erreurs sont enregistrées sans contenu
            sensible, et les valeurs qui ressemblent à des secrets sont masquées.
          </li>
          <li>
            <strong>Pas de paiement automatique :</strong> aucun débit réel n’est déclenché par le
            site à ce jour.
          </li>
        </ul>

        <h2>Ce qu’on ne prétend pas</h2>
        <ul>
          <li>Pas encore de certification SOC 2 ni ISO 27001.</li>
          <li>Pas encore d’audit de sécurité externe publié.</li>
          <li>
            Aucun système n’est parfait : on préfère te dire les limites plutôt que promettre
            l’impossible.
          </li>
        </ul>

        <h2>Ton rôle</h2>
        <ul>
          <li>Garde ton code CONNECT privé, il vaut un mot de passe.</li>
          <li>Ne le colle pas dans un site ou un message qui n’est pas le nôtre.</li>
          <li>Vérifie les réponses importantes avant de t’en servir.</li>
          <li>Si tu penses que ton code a fuité, contacte-nous tout de suite.</li>
        </ul>

        <h2>Signaler un problème</h2>
        <p>
          Écris-nous depuis la <a href="/contact">page contact</a>. Décris ce qui s’est passé, sans
          joindre ton code de session. On te répondra dès que possible.
        </p>

        <h2>Pour aller plus loin</h2>
        <div className="legal-grid">
          <a className="legal-card" href="/confidentialite">
            <strong>Confidentialité</strong>
            <span>Quelles données, pourquoi, combien de temps.</span>
          </a>
          <a className="legal-card" href="/docs">
            <strong>Docs</strong>
            <span>Mode d’emploi du compte et des crédits.</span>
          </a>
        </div>
      </div>
    </SiteShell>
  );
}
