/**
 * Best-effort index of published pages (Supabase user_pages, migration 0017).
 * A missing table never blocks publishing: the KV page already works, the
 * index only feeds the dashboard's project list.
 */

import { getSupabaseAdmin } from "@/lib/supabase/client";

export interface TrackPageInput {
  userId: string;
  slug: string;
  kind: "page" | "dashboard";
  title: string;
  url: string;
  /** Published HTML, kept to edit the page in place later. */
  html?: string;
  /** Host that stored the page. */
  baseUrl?: string;
}

export async function trackPage(input: TrackPageInput): Promise<boolean> {
  try {
    const { error } = await getSupabaseAdmin()
      .from("user_pages")
      .upsert(
        {
          user_id: input.userId,
          slug: input.slug,
          kind: input.kind,
          title: input.title.slice(0, 120),
          url: input.url,
          updated_at: new Date().toISOString(),
          ...(input.html !== undefined ? { html: input.html } : {}),
          ...(input.baseUrl !== undefined ? { base_url: input.baseUrl } : {}),
        },
        { onConflict: "slug" },
      );
    return !error;
  } catch {
    return false;
  }
}

export interface EditablePage {
  slug: string;
  title: string;
  url: string;
  html: string | null;
  baseUrl: string | null;
}

/**
 * Latest page of THIS user (ownership is the filter), with its HTML.
 * Null when the user never published a page.
 */
export async function latestEditablePage(userId: string): Promise<EditablePage | null> {
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("user_pages")
      .select("slug,title,url,html,base_url")
      .eq("user_id", userId)
      .eq("kind", "page")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    const row = data as {
      slug: string;
      title: string;
      url: string;
      html: string | null;
      base_url: string | null;
    };
    return {
      slug: row.slug,
      title: row.title,
      url: row.url,
      html: row.html,
      baseUrl: row.base_url,
    };
  } catch {
    return null;
  }
}

export interface TrackedPage {
  title: string;
  url: string;
  kind: string;
  createdAt: string;
}

export async function listTrackedPages(userId: string, limit = 10): Promise<TrackedPage[]> {
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("user_pages")
      .select("title,url,kind,created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error || !data) return [];
    return (data as Array<{ title: string; url: string; kind: string; created_at: string }>).map(
      (row) => ({ title: row.title, url: row.url, kind: row.kind, createdAt: row.created_at }),
    );
  } catch {
    return [];
  }
}
