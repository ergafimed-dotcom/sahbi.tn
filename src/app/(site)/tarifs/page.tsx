import type { Metadata } from "next";
import Link from "next/link";

import { LangToggle } from "@/components/site/LangToggle";
import { SiteShell } from "@/components/site/SiteShell";
import { PurchaseButton } from "@/components/payments/PurchaseButton";
import {
  CREDIT_PACKS,
  DEFAULT_WHATSAPP_NUMBER,
  PLAN_DEFINITIONS,
  type PlanDefinition,
} from "@/lib/contracts/plans";
import { getPublicEnv } from "@/lib/env/public";
import { toWaMeLink } from "@/lib/phone";
import { langDir, siteLang, type SiteLang } from "@/lib/site-language";

export const metadata: Metadata = {
  title: "Tarifs | Sahbi",
  description:
    "Les plans Sahbi : Free, Pro et Studio Pro, et des packs de crédits jusqu’à 10 TND. Assistant tunisien sur WhatsApp.",
};

const TXT = {
  fr: {
    kicker: "Tarifs",
    title: "Des plans simples.",
    lead: "Commence gratuitement sur WhatsApp, passe à Pro quand tu veux les images, la vidéo et la recherche approfondie.",
    plansTitle: "Les plans",
    packsTitle: "Crédits à la carte",
    packsLead:
      "Un pack = un ajout de crédits, 10 TND maximum. Si le paiement en ligne n’est pas encore ouvert, recharge via WhatsApp.",
    firstMonth: "le 1er mois",
    monthly: "/ mois",
    yearly: "/ an",
    freePrice: "0 TND",
    freeNote: "120 crédits offerts à l’ouverture",
    popular: "Le plus choisi",
    cta: "Charger des crédits",
    inviteCta: "Inviter un ami",
    inviteNote:
      "Crée ton code SAHBI-XXXXXX et ton QR d’invitation sur la page Inviter.",
    waMessage: "Je veux recharger des crédits Sahbi",
    packCredits: "crédits",
    footnote:
      "Prix en dinars tunisiens. Les crédits offerts ne sont pas remboursables : le plan Free s’arrête à 220 crédits offerts.",
    howTitle: "Comment ça marche",
    how: [
      "Écris à Sahbi sur WhatsApp : il te donne ton code CONNECT.",
      "Ouvre ton compte sur sahbi.tn/compte avec ce code.",
      "Choisis un pack ou un plan : on l’active avec toi.",
    ],
    whatsappCta: "Démarrer sur WhatsApp",
    subscribeMonthly: "Mensuel",
    subscribeYearly: "Annuel",
    buyPack: "Acheter",
  },
  ar: {
    kicker: "الباقات",
    title: "باقات واضحة.",
    lead: "ابدأ مجاناً على واتساب، وبطاقات Pro كي تحب الصور، الفيديو والبحث العميق.",
    plansTitle: "الباقات",
    packsTitle: "نقاط إضافية",
    packsLead:
      "كل باك يزيدلك نقاط، بحد أقصى 10 د.ت. إذا الخلاص على الإنترنت مازال ما تحلّش، اشحن عبر واتساب.",
    firstMonth: "الشهر الأول",
    monthly: "/ شهر",
    yearly: "/ سنة",
    freePrice: "0 د.ت",
    freeNote: "120 نقطة مجانية في البداية",
    popular: "الأكثر طلباً",
    cta: "اشحن نقاط",
    inviteCta: "ادعُ صاحبك",
    inviteNote: "اعمل كودك SAHBI-XXXXXX ورمز QR متاع الدعوة في صفحة «ادعُ».",
    waMessage: "نحب نشحن نقاط Sahbi",
    packCredits: "نقطة",
    footnote:
      "الأسعار بالدينار التونسي. النقاط المجانية ما تتسترجعش: باقة Free تتوقف عند 220 نقطة مجانية.",
    howTitle: "كيفاش يخدم",
    how: [
      "اكتب لـ Sahbi على واتساب: يعطيك كود CONNECT.",
      "حل حسابك في sahbi.tn/compte بالكود هذا.",
      "اختار باك ولا باقة: نفعّلوها معاك.",
    ],
    whatsappCta: "ابدأ على واتساب",
    subscribeMonthly: "شهري",
    subscribeYearly: "سنوي",
    buyPack: "اشري",
  },
} as const;

function money(value: number, lang: SiteLang): string {
  return lang === "ar" ? `${value} د.ت` : `${value} TND`;
}

function PriceBlock({
  plan,
  lang,
}: {
  plan: PlanDefinition;
  lang: SiteLang;
}) {
  const t = TXT[lang];
  if (!plan.price) {
    return (
      <>
        <div className="price-amount">{t.freePrice}</div>
        <div className="price-note">{t.freeNote}</div>
      </>
    );
  }
  return (
    <>
      <div className="price-amount">
        {money(plan.price.firstMonthTnd, lang)} <small>{t.firstMonth}</small>
      </div>
      <div className="price-note">
        {money(plan.price.monthlyTnd, lang)} {t.monthly}
      </div>
      <div className="price-note">
        {money(plan.price.yearlyTnd, lang)} {t.yearly}
      </div>
    </>
  );
}

export default async function TarifsPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string | string[] }>;
}) {
  const lang = siteLang((await searchParams).lang);
  const t = TXT[lang];
  const env = getPublicEnv();
  const whatsappNumber = env.whatsappNumber ?? DEFAULT_WHATSAPP_NUMBER;
  const waHref = toWaMeLink(whatsappNumber, t.waMessage);
  const planOrder = ["free", "pro", "studio-pro"] as const;

  return (
    <SiteShell kicker={t.kicker} title={t.title} lead={t.lead}>
      <div dir={langDir(lang)} lang={lang === "ar" ? "ar" : "fr"} className="legal-prose">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <LangToggle basePath="/tarifs" lang={lang} />
          <a className="legal-card !py-2 !px-4" href={waHref} target="_blank" rel="noopener noreferrer">
            <strong className="!text-xs">{t.whatsappCta}</strong>
          </a>
        </div>

        <h2>{t.plansTitle}</h2>
        <div className="price-grid">
          {planOrder.map((id) => {
            const plan = PLAN_DEFINITIONS[id];
            return (
              <article className="price-card" key={plan.id}>
                {plan.id === "pro" ? <span className="price-badge">{t.popular}</span> : null}
                <h3 className={plan.id === "pro" ? "mt-2" : undefined}>{plan.name}</h3>
                <p className="plan-tagline">{plan.tagline[lang]}</p>
                <PriceBlock plan={plan} lang={lang} />
                <ul>
                  {plan.features[lang].map((feature) => (
                    <li key={feature}>{feature}</li>
                  ))}
                </ul>
                {plan.price ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <PurchaseButton
                      item={{
                        kind: "plan",
                        plan: plan.id as "pro" | "studio-pro",
                        period: "monthly",
                      }}
                      label={t.subscribeMonthly}
                      lang={lang}
                    />
                    <PurchaseButton
                      item={{
                        kind: "plan",
                        plan: plan.id as "pro" | "studio-pro",
                        period: "yearly",
                      }}
                      label={t.subscribeYearly}
                      lang={lang}
                      variant="secondary"
                    />
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>

        <h2>{t.packsTitle}</h2>
        <p>{t.packsLead}</p>
        <div className="pack-grid">
          {CREDIT_PACKS.map((pack) => (
            <div className="pack-card" key={pack.id}>
              <div>
                <strong>{pack.name}</strong>
                <span>
                  {pack.credits} {t.packCredits}
                </span>
                <div className="mt-2">
                  <PurchaseButton
                    item={{ kind: "pack", packId: pack.id }}
                    label={t.buyPack}
                    lang={lang}
                    variant="secondary"
                  />
                </div>
              </div>
              <div className="pack-price">{money(pack.priceTnd, lang)}</div>
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-wrap gap-3">
          <a className="invite-link !mt-0" href={waHref} target="_blank" rel="noopener noreferrer">
            {t.cta}
          </a>
          <Link className="invite-link !mt-0" href="/inviter">
            {t.inviteCta}
          </Link>
        </div>
        <p className="note mt-4">{t.inviteNote}</p>

        <h2>{t.howTitle}</h2>
        <ol>
          {t.how.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>

        <p className="note">{t.footnote}</p>
      </div>
    </SiteShell>
  );
}
