/** Shared shapes for the /lab design proposals. */

export type ConceptId = "sticker";

export type PhoneMode = "light" | "dark";

export interface LabChannel {
  id: string;
  name: string;
  openSource: boolean;
  description: string;
  note: string;
  href: string | null;
  cta: string;
  /** Server-rendered QR (Telegram only) when a link is configured. */
  qrSvg: string | null;
}

export interface LabData {
  whatsappNumber: string | null;
  whatsappHref: string | null;
  whatsappWebHref: string;
  openingMessage: string;
  /** Server-rendered QR for the WhatsApp quick-connect link. */
  qrSvg: string | null;
  channels: LabChannel[];
  /** Public paths of the gallery illustrations, in order. */
  gallery: string[];
}
