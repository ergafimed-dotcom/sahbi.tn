import type { Metadata } from "next";
import { Bricolage_Grotesque, Noto_Kufi_Arabic, Space_Grotesk } from "next/font/google";
import type { ReactNode } from "react";

import "./lab.css";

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

export const metadata: Metadata = {
  title: "Sahbi · Design lab",
  description: "Deux directions visuelles pour la page d'accueil de Sahbi.",
  robots: { index: false, follow: false },
};

export default function LabLayout({ children }: { children: ReactNode }) {
  return (
    <div className={`${display.variable} ${sans.variable} ${arabic.variable}`}>
      {children}
    </div>
  );
}
