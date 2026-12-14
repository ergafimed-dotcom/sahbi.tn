import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { SiteShell } from "@/components/site/SiteShell";
import { PLAN_DEFINITIONS, type AccountPlan } from "@/lib/contracts/plans";
import { getPaymentIntent, tokenMatches } from "@/lib/payments/intents";
import { langDir, siteLang } from "@/lib/site-language";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Paiement confirmé | Sahbi",
  robots: { index: false, follow: false },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TXT = {
  fr: {
    kicker: "Paiement",
    title: "Paiement confirmé ✅",
    lead: "Merci, ton compte Sahbi est à jour.",
    plan: "Ton plan {plan} est actif{until}.",
    pack: "{credits} crédits ajoutés. Nouveau solde : {balance}.",
    pending: "Le paiement est en cours de confirmation. Recharge la page dans un instant.",
    failed: "Ce paiement n’a pas abouti. Aucun montant n’a été débité.",
    retry: "Voir les tarifs",
    account: "Mon compte",
  },
  ar: {
    kicker: "الخلاص",
    title: "الخلاص تمّ ✅",
    lead: "شكراً، حسابك تحدّث.",
    plan: "باقة {plan} مفعّلة{until}.",
    pack: "تزادو {credits} نقطة. الرصيد الجديد: {balance}.",
    pending: "الخلاص في مرحلة التأكيد. عاود حمّل الصفحة بعد لحظة.",
    failed: "الخلاص ما كمّلش. ما تتخصمش حتى مبلغ.",
    retry: "شوف الباقات",
    account: "حسابي",
  },
} as const;

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

export default async function PaymentSuccessPage({
  searchParams,
}: {
  searchParams: Promise<{ intent?: string | string[]; token?: string | string[]; lang?: string | string[] }>;
}) {
  const query = await searchParams;
  const lang = siteLang(query.lang);
  const intentId = typeof query.intent === "string" ? query.intent : "";
  const token = typeof query.token === "string" ? query.token : "";

  if (!UUID.test(intentId) || !token) notFound();

  const admin = getSupabaseAdmin();
  const intent = await getPaymentIntent(admin, intentId).catch(() => null);
  if (!intent || !tokenMatches(token, intent.token)) notFound();

  const { data: account } = await admin
    .from("accounts")
    .select("credits, plan, plan_expires_at")
    .eq("id", intent.account_id)
    .maybeSingle();
  const balance = (account as { credits?: number } | null)?.credits ?? 0;
  const plan = (intent.plan as AccountPlan | null) ?? "free";
  const expires = (account as { plan_expires_at?: string | null } | null)?.plan_expires_at;

  const t = TXT[lang];
  const detail =
    intent.status === "paid"
      ? intent.kind === "plan"
        ? fill(t.plan, {
            plan: PLAN_DEFINITIONS[plan]?.name ?? String(intent.plan),
            ...(expires
              ? {
                  until:
                    lang === "ar"
                      ? ` حتى ${new Date(expires).toLocaleDateString("ar-TN")}`
                      : ` jusqu’au ${new Date(expires).toLocaleDateString("fr-FR")}`,
                }
              : {}),
          })
        : fill(t.pack, { credits: String(intent.credits), balance: String(balance) })
      : intent.status === "pending"
        ? t.pending
        : t.failed;

  const langSuffix = lang === "ar" ? "?lang=ar" : "";

  return (
    <SiteShell kicker={t.kicker} title={t.title} lead={t.lead}>
      <div dir={langDir(lang)} lang={lang === "ar" ? "ar" : "fr"} className="legal-prose">
        <p className="text-base font-bold">{detail}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <a className="invite-link !mt-0" href={`/compte${langSuffix}`}>
            {t.account}
          </a>
          <a className="invite-link !mt-0" href={`/tarifs${langSuffix}`}>
            {t.retry}
          </a>
        </div>
      </div>
    </SiteShell>
  );
}
