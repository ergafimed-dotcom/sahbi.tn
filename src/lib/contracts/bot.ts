/**
 * Shapes of the dynamic bot configuration (bot_config table, 0022).
 * Pure: shared by the prompt builder, the webhook and the website.
 */

export interface BotPersona {
  name?: string;
  meaning?: string;
  identity?: string;
  tone?: string;
  language?: string;
}

export interface BotCopy {
  welcome?: string;
  lowCredits?: string;
  outOfCredits?: string;
  featureLocked?: string;
  upsell?: string;
  referralReward?: string;
  referralCapped?: string;
  arabicInvite?: string;
  promo?: string;
  promoDetail?: string;
  promoStartedAt?: string;
  promoUntil?: string;
}

export interface BotConfigView {
  persona: BotPersona;
  copy: BotCopy;
}
