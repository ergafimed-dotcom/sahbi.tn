import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { SiteShell } from "@/components/site/SiteShell";
import { getPaymentIntent, tokenMatches } from "@/lib/payments/intents";
import { langDir, siteLang } from "@/lib/site-language";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Paiement non abouti | Sahbi",
  robots: { index: false, follow: false },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TXT = {
  fr: {
    kicker: "Paiement",
    title: "Paiement non abouti.",
    lead: "Aucun montant n’a été débité : la commande peut être relancée.",
    retry: "Réessayer depuis les tarifs",
    account: "Mon compte",
  },
  ar: {
    kicker: "الخلاص",
    title: "الخلاص ما كمّلش.",
    lead: "ما تتخصمش حتى مبلغ: تنجّم تعاود الطلب.",
    retry: "عاود من صفحة الباقات",
    account: "حسابي",
  },
} as const;

export default async function PaymentFailurePage({
  searchParams,
}: {
  searchParams: Promise<{ intent?: string | string[]; token?: string | string[]; lang?: string | string[] }>;
}) {
  const query = await searchParams;
  const lang = siteLang(query.lang);
  const intentId = typeof query.intent === "string" ? query.intent : "";
  const token = typeof query.token === "string" ? query.token : "";

  if (!UUID.test(intentId) || !token) notFound();
  const intent = await getPaymentIntent(getSupabaseAdmin(), intentId).catch(() => null);
  if (!intent || !tokenMatches(token, intent.token)) notFound();

  const t = TXT[lang];
  const langSuffix = lang === "ar" ? "?lang=ar" : "";

  return (
    <SiteShell kicker={t.kicker} title={t.title} lead={t.lead}>
      <div dir={langDir(lang)} lang={lang === "ar" ? "ar" : "fr"} className="legal-prose">
        <div className="mt-2 flex flex-wrap gap-3">
          <a className="invite-link !mt-0" href={`/tarifs${langSuffix}`}>
            {t.retry}
          </a>
          <a className="invite-link !mt-0" href={`/compte${langSuffix}`}>
            {t.account}
          </a>
        </div>
      </div>
    </SiteShell>
  );
}
