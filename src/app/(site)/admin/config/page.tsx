import type { Metadata } from "next";

import { AdminConfigPanel } from "@/components/admin/AdminConfigPanel";

export const metadata: Metadata = {
  title: "Admin · Configuration | Sahbi",
  description: "Édition protégée de la configuration du bot.",
  robots: { index: false, follow: false },
};

export default function AdminConfigPage() {
  return (
    <div className="lab-b min-h-dvh bg-[var(--bg)] text-[var(--fg)]">
      <AdminConfigPanel />
    </div>
  );
}
