import Link from "next/link";

import type { SiteLang } from "@/lib/site-language";

/** FR / عربي switch for a page that supports `?lang=ar`. */
export function LangToggle({ basePath, lang }: { basePath: string; lang: SiteLang }) {
  return (
    <div className="lang-switch" role="group" aria-label="Langue / اللغة">
      <Link
        href={basePath}
        className={lang === "fr" ? "is-active" : undefined}
        aria-current={lang === "fr" ? "true" : undefined}
      >
        FR
      </Link>
      <Link
        href={`${basePath}?lang=ar`}
        className={lang === "ar" ? "is-active" : undefined}
        aria-current={lang === "ar" ? "true" : undefined}
      >
        عربي
      </Link>
    </div>
  );
}
