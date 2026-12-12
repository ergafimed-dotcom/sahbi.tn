"use client";

import Link from "next/link";
import { MotionConfig } from "motion/react";
import { useEffect, useState } from "react";

import { ConceptSticker } from "@/components/lab/concept-sticker";
import type { LabData, PhoneMode } from "@/components/lab/types";

export function LabShell({ data }: { data: LabData }) {
  const [theme, setTheme] = useState<PhoneMode>("light");

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const stored = window.localStorage.getItem("sahbi-lab-theme");
        if (stored === "light" || stored === "dark") setTheme(stored);
      } catch {
        // storage disabled: light is a fine default
      }
    });
  }, []);

  function changeTheme(mode: PhoneMode): void {
    setTheme(mode);
    try {
      window.localStorage.setItem("sahbi-lab-theme", mode);
    } catch {
      // ignore
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="sahbi-lab min-h-dvh">
        {/* Lab chrome: clearly a tool, not part of the landing page. */}
        <div className="sticky top-0 z-50 border-b border-white/10 bg-[#08080c]/90 text-white backdrop-blur-xl">
          <div className="mx-auto flex w-full max-w-[1400px] items-center justify-between gap-4 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-[13px] font-black text-[#08080c]">
                S
              </span>
              <div className="leading-none">
                <p className="text-[13px] font-bold tracking-tight">Sahbi · Design lab</p>
                <p className="mt-1 text-[10px] uppercase tracking-[0.22em] text-white/45">
                  B · Sticker Pop · même contenu
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="hidden text-[10px] font-medium uppercase tracking-[0.14em] text-white/35 sm:inline">
                Thème clair / sombre
              </span>
              <Link
                href="/"
                className="rounded-full border border-white/20 px-3.5 py-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/70 transition hover:border-white/50 hover:text-white"
              >
                ← Site actuel
              </Link>
            </div>
          </div>
        </div>

        <ConceptSticker data={data} theme={theme} onThemeChange={changeTheme} />
      </div>
    </MotionConfig>
  );
}
