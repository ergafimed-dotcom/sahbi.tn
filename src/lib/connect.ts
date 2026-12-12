/**
 * Device-aware WhatsApp connection helpers (pure and isomorphic).
 * Desktop gets the QR quick-connect card; mobile keeps the direct flow.
 */

import { OPENING_MESSAGE } from "@/lib/contracts/brand";
import { toWaMeLink } from "@/lib/phone";

export const DESKTOP_BREAKPOINT_PX = 768;

export type ConnectFlow = "qr" | "direct";

/** `https://wa.me/<digits>?text=<encoded opening message>` */
export function buildConnectLink(
  number: string,
  message: string = OPENING_MESSAGE,
): string {
  return toWaMeLink(number, message);
}

/** Opens WhatsApp Web/Desktop with the same pre-filled message. */
export function buildWhatsAppWebLink(message: string = OPENING_MESSAGE): string {
  return `https://web.whatsapp.com/send?text=${encodeURIComponent(message)}`;
}

/**
 * One-code message to Sahbi: a short session ref when available, otherwise
 * the CONNECT code. It never carries the invitation code (that is applied
 * server-side) and never two codes at once.
 */
export function buildSessionMessage(input: {
  shortRef?: string | null;
  code?: string | null;
}): string {
  const short = input.shortRef?.trim();
  if (short) return `Ahla ya Sahbi ! ref ${short}`;
  const code = input.code?.trim();
  if (code) return `Ahla ya Sahbi ! hetha code mte3i ${code}`;
  return "";
}

export function chooseConnectFlow(
  viewportWidth: number,
  desktopBreakpoint: number = DESKTOP_BREAKPOINT_PX,
): ConnectFlow {
  return viewportWidth >= desktopBreakpoint ? "qr" : "direct";
}
