import type { MetadataRoute } from "next";

import { getPublicEnv } from "@/lib/env/public";

export default function robots(): MetadataRoute.Robots {
  const base = getPublicEnv().siteUrl.replace(/\/+$/, "");
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/compte", "/api/", "/lab"],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
