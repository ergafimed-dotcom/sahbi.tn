import type { Metadata } from "next";

import { AdminInitiativesPanel } from "@/components/admin/AdminInitiativesPanel";

export const metadata: Metadata = {
  title: "Admin · Initiatives | Sahbi",
  description: "Suivi et contrôle des initiatives proactives du bot.",
  robots: { index: false, follow: false },
};

export default function AdminInitiativesPage() {
  return (
    <div className="lab-b min-h-dvh bg-[var(--bg)] text-[var(--fg)]">
      <AdminInitiativesPanel />
    </div>
  );
}
