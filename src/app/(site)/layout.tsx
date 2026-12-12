import { Bricolage_Grotesque, Noto_Kufi_Arabic, Space_Grotesk } from "next/font/google";
import type { ReactNode } from "react";

import "@/app/lab/lab.css";
import "./content.css";
import { SupportWidget } from "@/components/support/SupportWidget";
import { getPublicEnv } from "@/lib/env/public";

const display = Bricolage_Grotesque({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-lab-display",
});

const sans = Space_Grotesk({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-lab-sans",
});

const arabic = Noto_Kufi_Arabic({
  subsets: ["arabic"],
  weight: ["400", "700", "900"],
  display: "swap",
  variable: "--font-lab-arabic",
});

export default function SiteLayout({ children }: { children: ReactNode }) {
  const { whatsappNumber } = getPublicEnv();
  return (
    <div className={`${display.variable} ${sans.variable} ${arabic.variable}`}>
      {children}
      <SupportWidget whatsappNumber={whatsappNumber} />
    </div>
  );
}
