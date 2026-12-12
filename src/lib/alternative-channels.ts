/**
 * Secondary messaging channels shown after WhatsApp.
 *
 * Honesty rules:
 * - Telegram is first, but automated replies need a bot + webhook on the
 *   server side, so the UI says so instead of implying one-tap automation.
 * - Signal and Element X are open source; connecting means an invitation /
 *   contact / Matrix room, never auto-wiring a phone number.
 * - No closed enterprise tool is offered as a phone-number quick-connect.
 */

export const ALTERNATIVE_CHANNEL_IDS = ["telegram", "signal", "element"] as const;
export type AlternativeChannelId = (typeof ALTERNATIVE_CHANNEL_IDS)[number];

export interface AlternativeChannel {
  id: AlternativeChannelId;
  name: string;
  open_source: boolean;
  description: string;
  /** Accurate, user-facing connection steps. */
  connection_note: string;
  /** Configured deep link, or null when no link exists yet. */
  href: string | null;
  cta_label: string;
}

export interface AlternativeChannelUrls {
  telegramUrl?: string | null;
  signalUrl?: string | null;
  elementUrl?: string | null;
}

function cleanUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

/** Ordered secondary channels: Telegram first, then the open-source options. */
export function getAlternativeChannels(
  urls: AlternativeChannelUrls = {},
): AlternativeChannel[] {
  return [
    {
      id: "telegram",
      name: "Telegram",
      open_source: false,
      description: "Le plus simple à rejoindre depuis un lien ou un QR code.",
      connection_note:
        "Les réponses automatiques nécessitent un bot Telegram et un webhook côté serveur - un simple lien ne branche pas Sahbi.",
      href: cleanUrl(urls.telegramUrl),
      cta_label: "Ouvrir Telegram",
    },
    {
      id: "signal",
      name: "Signal",
      open_source: true,
      description: "Messagerie chiffrée de bout en bout, axée confidentialité.",
      connection_note:
        "Nécessite l'application Signal, puis un lien d'invitation ou un contact enregistré : aucun branchement automatique par numéro de téléphone.",
      href: cleanUrl(urls.signalUrl),
      cta_label: "Ouvrir Signal",
    },
    {
      id: "element",
      name: "Element X",
      open_source: true,
      description: "Client libre du réseau Matrix, décentralisé et chiffré.",
      connection_note:
        "Nécessite un compte Matrix (par ex. matrix.org), puis l'invitation à la room Sahbi - pas de connexion automatique par numéro.",
      href: cleanUrl(urls.elementUrl),
      cta_label: "Ouvrir Element X",
    },
  ];
}
