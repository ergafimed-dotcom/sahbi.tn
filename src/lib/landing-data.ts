import { readdir } from "node:fs/promises";
import path from "node:path";

import QRCode from "qrcode";

import type { LabData } from "@/components/lab/types";
import { getAlternativeChannels } from "@/lib/alternative-channels";
import { buildConnectLink, buildWhatsAppWebLink } from "@/lib/connect";
import { getPublicEnv } from "@/lib/env/public";

const QR_COLOR = { dark: "#16120e", light: "#ffffff" } as const;

/**
 * Data for the Sticker Pop landing page (v2.0) and the design lab.
 * Server-only: reads env, renders QR codes and lists the gallery folder.
 */
export async function getStickerData(): Promise<LabData> {
  const env = getPublicEnv();

  const whatsappHref = env.whatsappNumber
    ? buildConnectLink(env.whatsappNumber, env.openingMessage)
    : null;

  const [qrSvg, telegramQrSvg] = await Promise.all([
    whatsappHref
      ? QRCode.toString(whatsappHref, {
          type: "svg",
          margin: 1,
          width: 220,
          color: QR_COLOR,
        })
      : Promise.resolve(null),
    env.telegramUrl
      ? QRCode.toString(env.telegramUrl, {
          type: "svg",
          margin: 1,
          width: 140,
          color: QR_COLOR,
        }).catch(() => null)
      : Promise.resolve(null),
  ]);

  const channels = getAlternativeChannels({
    telegramUrl: env.telegramUrl,
    signalUrl: env.signalUrl,
    elementUrl: env.elementUrl,
  }).map((channel) => ({
    id: channel.id,
    name: channel.name,
    openSource: channel.open_source,
    description: channel.description,
    note: channel.connection_note,
    href: channel.href,
    cta: channel.cta_label,
    qrSvg: channel.id === "telegram" ? telegramQrSvg : null,
  }));

  // The gallery is a folder of illustrations: add or remove files and the
  // marquee follows, no code change needed.
  const galleryDir = path.join(process.cwd(), "public", "lab", "gallery");
  const gallery = (await readdir(galleryDir).catch(() => [] as string[]))
    .filter((file) => /\.(svg|png|jpe?g|webp|gif)$/i.test(file))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .map((file) => `/lab/gallery/${file}`);

  return {
    whatsappNumber: env.whatsappNumber,
    whatsappHref,
    whatsappWebHref: buildWhatsAppWebLink(env.openingMessage),
    openingMessage: env.openingMessage,
    qrSvg,
    channels,
    gallery,
  };
}
