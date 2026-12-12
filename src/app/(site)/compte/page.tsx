import type { Metadata } from "next";

import { AccountDashboard } from "@/components/account/AccountDashboard";
import { getPublicEnv } from "@/lib/env/public";

export const metadata: Metadata = {
  title: "Mon compte | Sahbi",
  description: "Ton code de session, tes crédits et ton usage de Sahbi.",
  robots: { index: false, follow: false },
};

export default function ComptePage() {
  const { whatsappNumber } = getPublicEnv();
  return (
    <div className="lab-b min-h-dvh bg-[var(--bg)] text-[var(--fg)]">
      <AccountDashboard whatsappNumber={whatsappNumber} />
    </div>
  );
}
