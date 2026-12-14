import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { SandboxPay } from "@/components/payments/SandboxPay";
import { SiteShell } from "@/components/site/SiteShell";
import { configuredPaymentProvider } from "@/lib/payments/config";
import { getPaymentIntent, tokenMatches } from "@/lib/payments/intents";
import { langDir, siteLang } from "@/lib/site-language";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Paiement (test) | Sahbi",
  robots: { index: false, follow: false },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TXT = {
  fr: {
    kicker: "Paiement · mode test",
    title: "Finaliser ton paiement.",
    lead: "Aucun argent réel n’est débité : le mode test confirme la commande dans la base.",
    order: "Commande",
    paidLead: "Cette commande est déjà payée.",
    openReceipt: "Voir le reçu",
    expired: "Cette commande n’est plus payable. Relance-la depuis la page Tarifs.",
  },
  ar: {
    kicker: "الخلاص · وضع التجربة",
    title: "كمّل الخلاص.",
    lead: "ما تتخصمش فلوس حقيقية: وضع التجربة يأكّد الطلب في قاعدة البيانات.",
    order: "الطلب",
    paidLead: "الطلب هذا تخلّص من قبل.",
    openReceipt: "شوف الوصل",
    expired: "الطلب هذا ما بقاش قابل للخلاص. عاودو من صفحة الباقات.",
  },
} as const;

export default async function SandboxCheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ token?: string | string[]; lang?: string | string[] }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const lang = siteLang(query.lang);
  const token = typeof query.token === "string" ? query.token : "";

  if (!UUID.test(id) || !token || configuredPaymentProvider() !== "sandbox") notFound();

  const intent = await getPaymentIntent(getSupabaseAdmin(), id).catch(() => null);
  if (!intent || !tokenMatches(token, intent.token)) notFound();

  const t = TXT[lang];
  const label = intent.metadata?.label?.[lang] ?? intent.metadata?.label?.fr ?? "Sahbi";
  const suffix = `intent=${intent.id}&token=${intent.token}${lang === "ar" ? "&lang=ar" : ""}`;

  return (
    <SiteShell kicker={t.kicker} title={t.title} lead={t.lead}>
      <div dir={langDir(lang)} lang={lang === "ar" ? "ar" : "fr"} className="legal-prose">
        <div className="rounded-3xl border-[3px] border-[var(--fg)] bg-[var(--card)] p-5 shadow-[6px_6px_0_0_var(--fg)]">
          <p className="updated">{t.order}</p>
          <p className="mt-1 text-lg font-black">{label}</p>
          <p className="mt-2 text-3xl font-black">{intent.amount_tnd} TND</p>

          {intent.status === "paid" ? (
            <>
              <p className="mt-3 text-sm font-bold">{t.paidLead}</p>
              <a href={`/paiement/succes?${suffix}`} className="invite-link">
                {t.openReceipt}
              </a>
            </>
          ) : intent.status === "pending" ? (
            <SandboxPay
              intentId={intent.id}
              token={intent.token}
              lang={lang}
              successUrl={`/paiement/succes?${suffix}`}
              failureUrl={`/paiement/echec?${suffix}`}
            />
          ) : (
            <p className="mt-3 text-sm font-bold">{t.expired}</p>
          )}
        </div>
      </div>
    </SiteShell>
  );
}
