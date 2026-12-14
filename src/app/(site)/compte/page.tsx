import type { Metadata } from "next";

import { AccountDashboard } from "@/components/account/AccountDashboard";
import { getPublicEnv } from "@/lib/env/public";
import { langDir, siteLang } from "@/lib/site-language";

export const metadata: Metadata = {
  title: "Mon compte | Sahbi",
  description: "Ton code de session, tes crédits et ton usage de Sahbi.",
  robots: { index: false, follow: false },
};

export default async function ComptePage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string | string[] }>;
}) {
  const lang = siteLang((await searchParams).lang);
  const { whatsappNumber } = getPublicEnv();
  return (
    <div dir={langDir(lang)} className="lab-b min-h-dvh bg-[var(--bg)] text-[var(--fg)]">
      <AccountDashboard whatsappNumber={whatsappNumber} lang={lang} />
    </div>
  );
}
