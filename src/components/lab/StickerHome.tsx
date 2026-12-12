"use client";

import { useEffect, useState } from "react";

import { ConceptSticker } from "@/components/lab/concept-sticker";
import type { LabData, PhoneMode } from "@/components/lab/types";

const THEME_KEY = "sahbi-theme-v2";

/** Landing page wrapper: theme state only, no design-lab chrome. */
export function StickerHome({ data }: { data: LabData }) {
  const [theme, setTheme] = useState<PhoneMode>("light");

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const stored = window.localStorage.getItem(THEME_KEY);
        if (stored === "light" || stored === "dark") setTheme(stored);
      } catch {
        // storage disabled: light is a fine default
      }
    });
  }, []);

  function changeTheme(mode: PhoneMode): void {
    setTheme(mode);
    try {
      window.localStorage.setItem(THEME_KEY, mode);
    } catch {
      // ignore
    }
  }

  return <ConceptSticker data={data} theme={theme} onThemeChange={changeTheme} />;
}
