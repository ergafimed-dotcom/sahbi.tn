import type { Metadata } from "next";

import { SiteShell } from "@/components/site/SiteShell";

export const metadata: Metadata = {
  title: "Docs | Sahbi",
  description:
    "Mode d’emploi de Sahbi : code CONNECT, compte, crédits, comptes liés, invitations et limites.",
};

export default function DocsPage() {
  return (
    <SiteShell
      kicker="Docs"
      title="Mode d’emploi."
      lead="De la première conversation WhatsApp au suivi de tes crédits."
    >
      <div className="legal-prose">
        <h2>1. Démarrer</h2>
        <ol>
          <li>Sur la page d’accueil, appuie sur « Démarrer sur WhatsApp ».</li>
          <li>Une nouvelle conversation s’ouvre avec Sahbi.</li>
          <li>Sahbi t’envoie un code unique, du type <code>CONNECT:1a2b3c…</code>.</li>
        </ol>
        <p>
          Chaque nouvelle conversation WhatsApp a son propre identifiant. Si tu ouvres une autre
          conversation, tu recevras un autre code : c’est normal.
        </p>

        <h2>2. Ouvrir ton compte sur le site</h2>
        <ol>
          <li>Va sur <a href="/compte">Mon compte</a>.</li>
          <li>Colle ton code CONNECT dans le champ.</li>
          <li>Ton compte s’ouvre avec 200 crédits.</li>
        </ol>
        <p>
          Garde ce code privé : il ouvre ton compte et ton solde, comme un mot de passe.
        </p>

        <h2>3. Les crédits</h2>
        <table>
          <tbody>
            <tr>
              <th>À l’ouverture</th>
              <td>200 crédits offerts</td>
            </tr>
            <tr>
              <th>Par identité vérifiée</th>
              <td>+35 crédits (WhatsApp vérifié, une fois)</td>
            </tr>
            <tr>
              <th>Par filleul vérifié</th>
              <td>+75 crédits pour l’hôte, après vérification du filleul</td>
            </tr>
            <tr>
              <th>Consommation</th>
              <td>1 crédit par 1 000 tokens, minimum 1 par échange</td>
            </tr>
            <tr>
              <th>Limite quotidienne</th>
              <td>Aucune : ton solde est le seul plafond</td>
            </tr>
          </tbody>
        </table>

        <h2>4. Vérifier ton identité</h2>
        <p>
          Ton numéro WhatsApp est vérifié quand tu écris à Sahbi : +35 crédits une seule fois. Depuis
          Mon compte, « Vérifier mon WhatsApp » ouvre la conversation avec le message prêt. La
          vérification Gmail / GitHub / Telegram arrive plus tard, avec un code par email.
        </p>

        <h2>5. Inviter un ami</h2>
        <p>
          Ton code d’invitation ressemble à <code>SAHBI-ABC123</code>. Quand ton ami ouvre son
          compte avec ce code, tu gagnes <strong>+75 crédits après qu’il a vérifié son WhatsApp</strong>.
          Lui garde ses 200 crédits de bienvenue.
        </p>

        <h2>6. Langues</h2>
        <p>
          Sahbi répond en dialecte tunisien, en français, en arabe et en anglais. Il suit normalement la langue
          que tu utilises.
        </p>

        <h2>7. Limites</h2>
        <ul>
          <li>Les réponses d’une IA peuvent être fausses : vérifie les informations importantes.</li>
          <li>Le service ne remplace pas un professionnel (santé, droit, finance).</li>
          <li>Le service peut évoluer, et certaines fonctions annoncées peuvent arriver plus tard.</li>
        </ul>

        <h2>8. Sécurité</h2>
        <ul>
          <li>Ne partage jamais ton code CONNECT.</li>
          <li>Le support ne te demandera pas ton code.</li>
          <li>En cas de doute, lis la <a href="/securite">page sécurité</a>.</li>
        </ul>

        <h2>Continuer</h2>
        <div className="legal-grid">
          <a className="legal-card" href="/compte">
            <strong>Mon compte</strong>
            <span>Solde, tokens, codes liés et historique.</span>
          </a>
          <a className="legal-card" href="/contact">
            <strong>Contact</strong>
            <span>Parler à l’équipe sur WhatsApp.</span>
          </a>
          <a className="legal-card" href="/confidentialite">
            <strong>Confidentialité</strong>
            <span>Quelles données et comment les supprimer.</span>
          </a>
          <a className="legal-card" href="/#faq">
            <strong>FAQ</strong>
            <span>Les questions fréquentes sur le produit.</span>
          </a>
        </div>
      </div>
    </SiteShell>
  );
}
