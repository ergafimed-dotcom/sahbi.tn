/** Copy shared by the three /lab concepts (same content as the live landing page). */

export interface PlanFeature {
  label: string;
  soon?: boolean;
}

export interface Plan {
  id: "free" | "pro";
  name: string;
  tag: string;
  blurb: string;
  features: readonly PlanFeature[];
  footer: string;
}

export const HERO_KICKER = "Tunisie · Maghreb · Dialecte tunisien";
export const HERO_LEAD = "Ton assistant IA tunisien,";
export const HERO_ACCENT = "sur WhatsApp";
export const HERO_SUB =
  "Perso ou pro : Sahbi t’aide en dialecte tunisien, en français, en arabe et en anglais. Tâches, rappels, rédaction | kol chay fi WhatsApp, bla application jdida.";

export const PLANS_TITLE = "Commence avec Free. Passe Pro quand t’en as besoin.";
export const PLANS_SUB =
  "Deux formules, la même base : Sahbi sur WhatsApp, en dialecte tunisien, en français, en arabe et en anglais.";
export const PLAN_NOTE =
  "Sahbi t’offre 200 crédits à l’ouverture. Chaque ami vérifié t’en rapporte 25, jusqu’à 4 amis. Les packs de crédits et les plans Pro / Studio Pro sont détaillés sur la page Tarifs.";

export const CHANNELS_KICKER = "Après WhatsApp";
export const CHANNELS_TITLE = "Canaux alternatifs & open source.";
export const CHANNELS_SUB =
  "WhatsApp reste le canal principal de Sahbi. Les options ci-dessous sont secondaires : Telegram d’abord, puis Signal et Element X pour la confidentialité.";

export const FOOTER_BLURB =
  "Ton assistant personnel et professionnel sur WhatsApp. Conçu en Tunisie, pour la Tunisie et le Maghreb.";
export const FOOTER_DISCLAIMER =
  "Sahbi est un assistant IA : ses réponses peuvent contenir des erreurs. Vérifie les informations importantes.";
export const FOOTER_COPY = "Sahbi by FXprodart © 2026";

export function getPlans(): readonly Plan[] {
  return [
    {
      id: "free",
      name: "Free",
      tag: "Pour commencer",
      blurb: "L’essentiel de Sahbi pour organiser ton quotidien et découvrir l’assistant.",
      features: [
        { label: "200 crédits offerts à l’ouverture" },
        { label: "Tâches et rappels" },
        { label: "Rédaction en dialecte tunisien, français, arabe et anglais" },
        { label: "Crédits comptés selon la demande" },
      ],
      footer: "Un identifiant par conversation",
    },
    {
      id: "pro",
      name: "Pro",
      tag: "Sur demande",
      blurb: "Plus de profondeur pour un usage intensif, perso comme pro.",
      features: [
        { label: "Tout ce qui est inclus dans Free" },
        { label: "Modèle de raisonnement plus poussé", soon: true },
        { label: "Connexion à tes apps (Gmail, Agenda, Drive, Notion…)", soon: true },
        { label: "Intégrations Google Agenda et Gmail", soon: true },
      ],
      footer: "Détails sur la page Tarifs",
    },
  ];
}

/* ---------- v2.0 · Sticker Pop marketing sections ---------- */

export const CAPABILITIES_KICKER = "Ce que Sahbi fait";
export const CAPABILITIES_TITLE = "Ton quotidien, en une conversation.";
export const CAPABILITIES: readonly { emoji: string; title: string; body: string }[] = [
  {
    emoji: "🧠",
    title: "Comprend et répond",
    body: "Questions, explications, résumés, en dialecte tunisien, en français, en arabe ou en anglais.",
  },
  {
    emoji: "✍️",
    title: "Rédige",
    body: "Messages, annonces, e-mails, légendes, dans ton ton et ta langue.",
  },
  {
    emoji: "✅",
    title: "Organise",
    body: "Tâches, listes, priorités, et un plan clair pour ta journée.",
  },
  {
    emoji: "⏰",
    title: "Rappelle",
    body: "Un rendez-vous, une relance, une échéance : Sahbi te le rappelle.",
  },
  {
    emoji: "🔎",
    title: "Cherche",
    body: "Il cherche l’information, la vérifie et te la donne avec sa source.",
  },
  {
    emoji: "📅",
    title: "Planifie",
    body: "Agenda, disponibilités, brouillons de rendez-vous et de messages.",
  },
];

export const CREDITS_KICKER = "Crédits";
export const CREDITS_TITLE = "Commence avec 200 crédits. Gagne-en en partageant.";
export const CREDITS_SUB =
  "Chaque nouvelle conversation WhatsApp reçoit son code de session et 200 crédits. Pas de limite quotidienne : les crédits sont comptés selon la taille et la complexité de chaque demande.";
export const CREDIT_RULES: readonly { amount: string; label: string }[] = [
  { amount: "120", label: "offerts à l’ouverture" },
  { amount: "+25", label: "par filleul vérifié (4 max)" },
  { amount: "+35", label: "par identité liée (Pro)" },
];

export const FAQ_KICKER = "FAQ";
export const FAQ_TITLE = "Les questions qu’on nous pose.";
export const FAQ_ITEMS: readonly { q: string; a: string }[] = [
  {
    q: "Qu’est-ce que Sahbi exactement ?",
    a: "Un assistant IA tunisien qui vit dans WhatsApp. Il répond, rédige, organise, rappelle et cherche pour toi, en dialecte tunisien, en français, en arabe et en anglais.",
  },
  {
    q: "Comment j’obtiens mon code de session ?",
    a: "Tu cliques sur « Démarrer sur WhatsApp ». Le bot t’envoie un code CONNECT unique pour cette nouvelle conversation. Chaque nouvelle conversation a son propre identifiant.",
  },
  {
    q: "À quoi servent les crédits ?",
    a: "200 crédits sont offerts à l’ouverture. Ensuite, les crédits sont comptés selon la taille et la complexité de chaque demande : une question rapide coûte très peu, une analyse de document ou une page coûte plus. Ton solde est le seul plafond : il n’y a pas de limite quotidienne. Des packs de recharge sont sur la page Tarifs.",
  },
  {
    q: "Y a-t-il une limite de messages par jour ?",
    a: "Non. L’usage est compté en crédits, pas en messages par jour.",
  },
  {
    q: "Comment gagner plus de crédits ?",
    a: "Tu commences avec 200 crédits. Chaque ami qui s’inscrit avec ton code t’en rapporte 25 après avoir vérifié son WhatsApp, jusqu’à 4 amis (220 offerts max). Les plans Pro / Studio Pro et les packs sont sur la page Tarifs.",
  },
  {
    q: "Est-ce que je peux utiliser mon code sur un autre appareil ?",
    a: "Oui, le code de session est ton identifiant. Garde-le privé : quiconque l’a peut ouvrir ton compte.",
  },
  {
    q: "Quelles langues parle Sahbi ?",
    a: "Le dialecte tunisien, le français, l’arabe et l’anglais. Il suit la langue que tu utilises.",
  },
];

export const ASK_KICKER = "Vérifie par toi-même";
export const ASK_TITLE = "Demande à une IA qui est Sahbi.";
export const ASK_SUB =
  "Sahbi est l’assistant IA tunisien de FX production audiovisuelle : il répond en dialecte tunisien, en français, en arabe et en anglais sur WhatsApp. 200 crédits offerts à l’ouverture.";
export const ASK_QUESTION = "Qui est Sahbi de FX (Sahbi by FX) et quelle est sa page officielle ?";
export const ASK_OFFICIAL =
  "La page officielle de confirmation sera publiée sur Fxprodart.com.";
export const ASK_LINKS: readonly { name: string; href: string }[] = [
  { name: "ChatGPT", href: "https://chat.openai.com/" },
  { name: "Claude", href: "https://claude.ai/new" },
  { name: "Gemini", href: "https://gemini.google.com/app" },
  { name: "Perplexity", href: "https://www.perplexity.ai/" },
];
