/**
 * Web search + page extraction for the host agent.
 *
 * Providers (server-only keys, owner account): Exa is primary, Tavily is
 * the fallback. Search results are public web content, so the owner key is
 * not a per-user credential: no WhatsApp user's data is exposed by a
 * search call. Wire the keys with EXA_API_KEY / TAVILY_API_KEY.
 */

type FetchLike = typeof fetch;

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
  publishedAt?: string;
}

export interface WebSearchOutput {
  provider: "exa" | "tavily";
  results: WebSearchResult[];
}

export interface WebExtractOutput {
  provider: "exa" | "tavily";
  pages: Array<{ url: string; title?: string; text: string }>;
}

const EXA_API = "https://api.exa.ai";
const TAVILY_API = "https://api.tavily.com";

async function postJson<T>(input: {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  fetchImpl: FetchLike;
}): Promise<T> {
  const response = await input.fetchImpl(input.url, {
    method: "POST",
    headers: { "content-type": "application/json", ...input.headers },
    body: JSON.stringify(input.body),
  });
  const detail = await response.text().catch(() => "");
  if (!response.ok) {
    throw new Error(`Search request failed (${response.status}): ${detail.slice(0, 200)}`);
  }
  try {
    return JSON.parse(detail) as T;
  } catch {
    throw new Error("Search request failed: invalid JSON response.");
  }
}

interface ExaSearchResponse {
  results?: Array<{
    title?: string;
    url?: string;
    publishedDate?: string;
    highlights?: string[];
    text?: string;
  }>;
}

async function searchExa(input: {
  apiKey: string;
  query: string;
  limit: number;
  fetchImpl: FetchLike;
}): Promise<WebSearchResult[]> {
  const data = await postJson<ExaSearchResponse>({
    url: `${EXA_API}/search`,
    headers: { "x-api-key": input.apiKey },
    body: {
      query: input.query,
      type: "auto",
      numResults: input.limit,
      contents: { highlights: true },
    },
    fetchImpl: input.fetchImpl,
  });
  return (data.results ?? [])
    .filter((item) => typeof item.url === "string")
    .map((item) => ({
      title: item.title ?? "",
      url: item.url as string,
      snippet: (item.highlights?.join(" ") ?? item.text ?? "").slice(0, 600),
      ...(item.publishedDate ? { publishedAt: item.publishedDate } : {}),
    }));
}

interface TavilySearchResponse {
  results?: Array<{
    title?: string;
    url?: string;
    content?: string;
    published_date?: string;
  }>;
}

async function searchTavily(input: {
  apiKey: string;
  query: string;
  limit: number;
  topic: "general" | "news";
  fetchImpl: FetchLike;
}): Promise<WebSearchResult[]> {
  const data = await postJson<TavilySearchResponse>({
    url: `${TAVILY_API}/search`,
    headers: { authorization: `Bearer ${input.apiKey}` },
    body: {
      query: input.query,
      max_results: input.limit,
      topic: input.topic,
      search_depth: "basic",
    },
    fetchImpl: input.fetchImpl,
  });
  return (data.results ?? [])
    .filter((item) => typeof item.url === "string")
    .map((item) => ({
      title: item.title ?? "",
      url: item.url as string,
      snippet: (item.content ?? "").slice(0, 600),
      ...(item.published_date ? { publishedAt: item.published_date } : {}),
    }));
}

/** Exa first, Tavily fallback. Throws a clear error when neither is set. */
export async function searchWeb(input: {
  query: string;
  limit?: number;
  topic?: "general" | "news";
  exaApiKey?: string;
  tavilyApiKey?: string;
  fetchImpl?: FetchLike;
}): Promise<WebSearchOutput> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const limit = Math.min(Math.max(input.limit ?? 5, 1), 20);
  const errors: string[] = [];

  if (input.exaApiKey) {
    try {
      const results = await searchExa({
        apiKey: input.exaApiKey,
        query: input.query,
        limit,
        fetchImpl,
      });
      if (results.length > 0) return { provider: "exa", results };
      errors.push("exa: no results");
    } catch (error) {
      errors.push(`exa: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (input.tavilyApiKey) {
    try {
      const results = await searchTavily({
        apiKey: input.tavilyApiKey,
        query: input.query,
        limit,
        topic: input.topic ?? "general",
        fetchImpl,
      });
      if (results.length > 0) return { provider: "tavily", results };
      errors.push("tavily: no results");
    } catch (error) {
      errors.push(`tavily: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (!input.exaApiKey && !input.tavilyApiKey) {
    throw new Error(
      "Web search is not configured: add EXA_API_KEY or TAVILY_API_KEY to .env.local.",
    );
  }
  throw new Error(`Web search failed (${errors.join("; ")}).`);
}

interface ExaContentsResponse {
  results?: Array<{ url?: string; title?: string; text?: string }>;
}

interface TavilyExtractResponse {
  results?: Array<{ url?: string; raw_content?: string }>;
  failed_results?: Array<{ url?: string; error?: string }>;
}

/** Reads full page text for the given URLs (Exa contents, Tavily fallback). */
export async function extractWeb(input: {
  urls: string[];
  exaApiKey?: string;
  tavilyApiKey?: string;
  fetchImpl?: FetchLike;
}): Promise<WebExtractOutput> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const urls = input.urls.slice(0, 5);
  const errors: string[] = [];

  if (input.exaApiKey) {
    try {
      const data = await postJson<ExaContentsResponse>({
        url: `${EXA_API}/contents`,
        headers: { "x-api-key": input.exaApiKey },
        body: { urls, text: { maxCharacters: 8000 } },
        fetchImpl,
      });
      const pages = (data.results ?? [])
        .filter((item) => typeof item.url === "string" && typeof item.text === "string")
        .map((item) => ({
          url: item.url as string,
          ...(item.title ? { title: item.title } : {}),
          text: (item.text as string).slice(0, 8000),
        }));
      if (pages.length > 0) return { provider: "exa", pages };
      errors.push("exa: no contents");
    } catch (error) {
      errors.push(`exa: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (input.tavilyApiKey) {
    try {
      const data = await postJson<TavilyExtractResponse>({
        url: `${TAVILY_API}/extract`,
        headers: { authorization: `Bearer ${input.tavilyApiKey}` },
        body: { urls, extract_depth: "basic" },
        fetchImpl,
      });
      const pages = (data.results ?? [])
        .filter((item) => typeof item.url === "string" && typeof item.raw_content === "string")
        .map((item) => ({
          url: item.url as string,
          text: (item.raw_content as string).slice(0, 8000),
        }));
      if (pages.length > 0) return { provider: "tavily", pages };
      errors.push("tavily: no contents");
    } catch (error) {
      errors.push(`tavily: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (!input.exaApiKey && !input.tavilyApiKey) {
    throw new Error(
      "Web extract is not configured: add EXA_API_KEY or TAVILY_API_KEY to .env.local.",
    );
  }
  throw new Error(`Web extract failed (${errors.join("; ")}).`);
}
