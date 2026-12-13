import type { MetadataRoute } from "next";

import { getPublicEnv } from "@/lib/env/public";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = getPublicEnv().siteUrl.replace(/\/+$/, "");
  const paths = [
    { path: "", priority: 1 },
    { path: "/tarifs", priority: 0.9 },
    { path: "/inviter", priority: 0.8 },
    { path: "/docs", priority: 0.8 },
    { path: "/contact", priority: 0.7 },
    { path: "/securite", priority: 0.6 },
    { path: "/accessibilite", priority: 0.5 },
    { path: "/confidentialite", priority: 0.5 },
    { path: "/conditions", priority: 0.5 },
  ];
  return paths.map(({ path, priority }) => ({
    url: `${base}${path}`,
    lastModified: new Date(),
    changeFrequency: "monthly",
    priority,
  }));
}
