/**
 * Secondary "Alternative / Open-Source Channels" section.
 * WhatsApp stays primary; these are link-based options with honest notes.
 * No hooks, so it renders in both server and client trees.
 */

import { getAlternativeChannels, type AlternativeChannel } from "@/lib/alternative-channels";
import { getPublicEnv } from "@/lib/env/public";

export interface AlternativeChannelsProps {
  variant?: "section" | "compact";
  /** Server-generated QR (landing page only) for a configured Telegram link. */
  telegramQrSvg?: string | null;
}

function ChannelCard({
  channel,
  qrSvg,
}: {
  channel: AlternativeChannel;
  qrSvg?: string | null;
}) {
  return (
    <li className="flex flex-col border border-border bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-black uppercase tracking-[0.14em] text-foreground">
          {channel.name}
        </h3>
        <span className="border border-border px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.14em] text-faint">
          {channel.open_source ? "Open source" : "Messagerie"}
        </span>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-muted">{channel.description}</p>
      <p className="mt-2 text-[11px] leading-relaxed text-faint">{channel.connection_note}</p>

      {channel.id === "telegram" && qrSvg ? (
        <div
          className="mt-3 w-24 bg-white p-2 [&_svg]:block [&_svg]:h-auto [&_svg]:w-full"
          dangerouslySetInnerHTML={{ __html: qrSvg }}
        />
      ) : null}

      <div className="mt-auto pt-4">
        {channel.href ? (
          <a
            href={channel.href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-9 items-center border border-accent px-3 text-[10px] font-bold uppercase tracking-[0.14em] text-accent transition-colors hover:bg-accent hover:text-accent-foreground"
          >
            {channel.cta_label}
          </a>
        ) : (
          <span className="inline-flex min-h-9 items-center border border-border px-3 text-[10px] font-bold uppercase tracking-[0.14em] text-faint">
            Lien à configurer
          </span>
        )}
      </div>
    </li>
  );
}

export function AlternativeChannels({
  variant = "section",
  telegramQrSvg = null,
}: AlternativeChannelsProps) {
  const env = getPublicEnv();
  const channels = getAlternativeChannels({
    telegramUrl: env.telegramUrl,
    signalUrl: env.signalUrl,
    elementUrl: env.elementUrl,
  });

  const grid = (
    <ul className="grid gap-4 md:grid-cols-3">
      {channels.map((channel) => (
        <ChannelCard
          key={channel.id}
          channel={channel}
          qrSvg={channel.id === "telegram" ? telegramQrSvg : null}
        />
      ))}
    </ul>
  );

  if (variant === "compact") {
    return (
      <section aria-labelledby="alt-channels-compact" className="border border-border bg-surface">
        <header className="border-b border-border px-4 py-3">
          <h2
            id="alt-channels-compact"
            className="text-[11px] font-black uppercase tracking-[0.2em] text-accent"
          >
            Canaux alternatifs
          </h2>
        </header>
        <div className="p-4">
          <p className="mb-3 text-xs leading-relaxed text-faint">
            WhatsApp reste le canal principal. Telegram (bot gratuit Sahbi) en premier, puis
            Signal et Element X (open source) : chaque lien est à configurer côté serveur.
          </p>
          {grid}
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="alt-channels-title" className="border-b border-border">
      <div className="mx-auto w-full max-w-6xl px-5 py-16 sm:px-8 sm:py-20">
        <div className="max-w-2xl">
          <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-accent">
            Après WhatsApp
          </p>
          <h2
            id="alt-channels-title"
            className="mt-4 text-3xl font-black leading-tight tracking-tight text-foreground sm:text-4xl"
          >
            Canaux alternatifs & open source.
          </h2>
          <p className="mt-4 max-w-xl text-base leading-relaxed text-muted">
            WhatsApp reste le canal principal de Sahbi. Les options ci-dessous sont secondaires :
            Telegram d’abord, puis Signal et Element X pour la confidentialité.
          </p>
        </div>
        <div className="mt-10">{grid}</div>
      </div>
    </section>
  );
}
