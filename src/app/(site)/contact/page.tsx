import type { Metadata } from "next";

import { SiteShell } from "@/components/site/SiteShell";
import { getPublicEnv } from "@/lib/env/public";

export const metadata: Metadata = {
  title: "Contact | Sahbi",
  description: "Parler à l’équipe Sahbi sur WhatsApp : support, crédits, données ou partenariats.",
};

export default function ContactPage() {
  const { whatsappNumber } = getPublicEnv();
  const waHref = whatsappNumber
    ? `https://wa.me/${whatsappNumber.replace(/\D/g, "")}?text=${encodeURIComponent(
        "Ahla ya Sahbi ! 3andi so2al 3la Sahbi.",
      )}`
    : null;

  return (
    <SiteShell
      kicker="Contact"
      title="On est là."
      lead="Une question, un problème de compte, une demande sur tes données : écris-nous."
    >
      <div className="legal-prose">
        <h2>WhatsApp</h2>
        <p>
          C’est le canal le plus direct.{" "}
          {waHref ? (
            <a href={waHref} target="_blank" rel="noopener noreferrer">
              Ouvrir la conversation WhatsApp
            </a>
          ) : (
            "Le numéro sera publié ici."
          )}
        </p>
        <p>On répond dès que possible, sans promesse d’horaire à la minute.</p>

        <h2>Pour quoi nous écrire</h2>
        <ul>
          <li>Un problème technique sur le site ou le compte.</li>
          <li>Une question sur les crédits, un ajout de compte ou une invitation.</li>
          <li>Une demande d’accès, de correction ou de suppression de données.</li>
          <li>Un signalement de sécurité.</li>
          <li>Une question presse, partenariat ou entreprise.</li>
        </ul>

        <h2>Support instantané</h2>
        <p>
          Le bouton « Aide » en bas de page ouvre Sahbi app, le support du site. Il répond
          immédiatement aux questions simples, et te redirige vers WhatsApp quand il faut un humain.
        </p>

        <h2>Compte</h2>
        <p>
          Pour voir ton solde et tes codes, va sur <a href="/compte">Mon compte</a>. Pour le mode
          d’emploi, lis les <a href="/docs">Docs</a>.
        </p>

        <h2>Sécurité</h2>
        <p>
          Ne partage jamais ton code CONNECT avec quelqu’un qui prétend être le support. On ne te le
          demandera pas. Plus d’infos sur la <a href="/securite">page sécurité</a>.
        </p>
      </div>
    </SiteShell>
  );
}
