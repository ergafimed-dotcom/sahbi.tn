import type { Metadata } from "next";

import { InviterForm } from "@/components/site/InviterForm";
import { LangToggle } from "@/components/site/LangToggle";
import { SiteShell } from "@/components/site/SiteShell";
import { DEFAULT_WHATSAPP_NUMBER } from "@/lib/contracts/plans";
import { getPublicEnv } from "@/lib/env/public";
import { langDir, siteLang } from "@/lib/site-language";

export const metadata: Metadata = {
  title: "Inviter | Sahbi",
  description:
    "Crée ton code d’invitation SAHBI-XXXXXX et ton QR pour inviter tes amis sur WhatsApp.",
};

const TXT = {
  fr: {
    kicker: "Inviter",
    title: "Ton code, ton QR.",
    lead: "Remplis ta carte, on te donne un code SAHBI-XXXXXX à partager sur WhatsApp.",
  },
  ar: {
    kicker: "ادعُ",
    title: "كودك ورمز QR.",
    lead: "عمّر الجذاذة، نعطيوك كود SAHBI-XXXXXX تشاركو على واتساب.",
  },
} as const;

export default async function InviterPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string | string[] }>;
}) {
  const lang = siteLang((await searchParams).lang);
  const t = TXT[lang];
  const whatsappNumber = getPublicEnv().whatsappNumber ?? DEFAULT_WHATSAPP_NUMBER;

  return (
    <SiteShell kicker={t.kicker} title={t.title} lead={t.lead}>
      <div dir={langDir(lang)} lang={lang === "ar" ? "ar" : "fr"} className="legal-prose">
        <LangToggle basePath="/inviter" lang={lang} />
        <InviterForm lang={lang} whatsappNumber={whatsappNumber} />
      </div>
    </SiteShell>
  );
}
