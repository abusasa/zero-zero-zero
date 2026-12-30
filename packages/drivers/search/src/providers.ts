import { decodeHtmlEntities } from "./html.js";

export type SearchProviderName = "searxng" | "duckduckgo" | "tavily";

export interface SearchResultItem {
  title: string;
  url: string;
  snippet: string;
  engine?: string;
}

export interface SearchQueryOptions {
  query: string;
  maxResults: number;
  language?: string;
  signal?: AbortSignal;
  userAgent: string;
  fetchFn: typeof fetch;
}

interface SearxngJsonResult {
  title?: unknown;
  url?: unknown;
  content?: unknown;
  snippet?: unknown;
  engine?: unknown;
}

interface SearxngJsonResponse {
  results?: unknown;
}

export async function querySearxng(
  searxngUrl: string,
  options: SearchQueryOptions,
): Promise<SearchResultItem[]> {
  const base = searxngUrl.replace(/\/+$/, "");
  const endpoint = new URL(`${base}/search`);
  endpoint.searchParams.set("format", "json");
  endpoint.searchParams.set("q", options.query);
  if (options.language) {
    endpoint.searchParams.set("language", options.language);
  }

  const response = await options.fetchFn(endpoint.toString(), {
    method: "GET",
    headers: {
      Accept: "application/json",
      "User-Agent": options.userAgent,
    },
    signal: options.signal,
  });

  if (!response.ok) {
    throw new Error(`SearXNG returned HTTP ${response.status}`);
  }

  const payload = (await response.json()) as SearxngJsonResponse;
  if (!payload || !Array.isArray(payload.results)) {
    throw new Error("SearXNG returned invalid JSON payload");
  }

  const items: SearchResultItem[] = [];
  for (const raw of payload.results as SearxngJsonResult[]) {
    if (items.length >= options.maxResults) break;
    const url = typeof raw.url === "string" ? raw.url.trim() : "";
    if (!url) continue;
    const title =
      typeof raw.title === "string" && raw.title.trim().length > 0
        ? raw.title.trim()
        : url;
    const snippetSource =
      typeof raw.content === "string"
        ? raw.content
        : typeof raw.snippet === "string"
          ? raw.snippet
          : "";
    const engine = typeof raw.engine === "string" ? raw.engine : undefined;

    items.push({
      title,
      url,
      snippet: snippetSource.replace(/\s+/g, " ").trim(),
      engine,
    });
  }

  return items;
}

function unwrapDuckDuckGoUrl(rawHref: string): string {
  const decoded = decodeHtmlEntities(rawHref).trim();
  if (!decoded) return "";

  let normalized = decoded;
  if (normalized.startsWith("//")) {
    normalized = `https:${normalized}`;
  } else if (normalized.startsWith("/")) {
    normalized = `https://duckduckgo.com${normalized}`;
  }

  try {
    const parsed = new URL(normalized);
    if (
      (parsed.hostname.endsWith("duckduckgo.com") && parsed.pathname.startsWith("/l/")) ||
      parsed.searchParams.has("uddg")
    ) {
      const target = parsed.searchParams.get("uddg");
      if (target) {
        return target;
      }
    }
    return parsed.toString();
  } catch {
    return decoded;
  }
}

function stripTagsAndClean(htmlSnippet: string): string {
  return decodeHtmlEntities(htmlSnippet.replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

function extractAttr(attrs: string, name: string): string {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const m = re.exec(attrs);
  return m?.[1] ?? m?.[2] ?? "";
}

export function parseDuckDuckGoHtml(html: string, maxResults: number): SearchResultItem[] {
  const results: SearchResultItem[] = [];
  const seenUrls = new Set<string>();

  const snippetRegex =
    /<(?:a|div|span)\b[^>]*class=["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|span)>/gi;
  const snippets: string[] = [];
  let snippetMatch: RegExpExecArray | null;
  while ((snippetMatch = snippetRegex.exec(html)) !== null) {
    snippets.push(stripTagsAndClean(snippetMatch[1] ?? ""));
  }

  const anchorRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;

  // Strategy 1: Standard html.duckduckgo.com/html/ markup (class contains result__a)
  let htmlIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = anchorRegex.exec(html)) !== null) {
    if (results.length >= maxResults) break;
    const attrs = m[1] ?? "";
    const cls = extractAttr(attrs, "class");
    if (!/\bresult__a\b/.test(cls)) continue;
    const href = unwrapDuckDuckGoUrl(extractAttr(attrs, "href"));
    const title = stripTagsAndClean(m[2] ?? "");
    const snippet = snippets[htmlIdx] ?? "";
    htmlIdx += 1;
    if (!href || !/^https?:\/\//i.test(href) || seenUrls.has(href)) continue;
    seenUrls.add(href);
    results.push({
      title: title || href,
      url: href,
      snippet,
      engine: "duckduckgo",
    });
  }

  if (results.length > 0) {
    return results;
  }

  // Strategy 2: lite.duckduckgo.com/lite/ table markup (class contains result-link)
  const liteSnippetRegex =
    /<td\b[^>]*class=["'][^"']*\bresult-snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/td>/gi;
  const liteSnippets: string[] = [];
  let liteSnap: RegExpExecArray | null;
  while ((liteSnap = liteSnippetRegex.exec(html)) !== null) {
    liteSnippets.push(stripTagsAndClean(liteSnap[1] ?? ""));
  }

  anchorRegex.lastIndex = 0;
  let liteIdx = 0;
  while ((m = anchorRegex.exec(html)) !== null) {
    if (results.length >= maxResults) break;
    const attrs = m[1] ?? "";
    const cls = extractAttr(attrs, "class");
    if (!/\bresult-link\b/.test(cls)) continue;
    const href = unwrapDuckDuckGoUrl(extractAttr(attrs, "href"));
    const title = stripTagsAndClean(m[2] ?? "");
    const snippet = liteSnippets[liteIdx] ?? "";
    liteIdx += 1;
    if (!href || !/^https?:\/\//i.test(href) || seenUrls.has(href)) continue;
    seenUrls.add(href);
    results.push({
      title: title || href,
      url: href,
      snippet,
      engine: "duckduckgo-lite",
    });
  }

  return results;
}

export async function queryDuckDuckGo(
  options: SearchQueryOptions,
): Promise<SearchResultItem[]> {
  const endpoints = [
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent(options.query)}`,
    `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(options.query)}`,
  ];

  let lastError: Error | null = null;
  for (const url of endpoints) {
    try {
      const response = await options.fetchFn(url, {
        method: "GET",
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent": options.userAgent,
        },
        signal: options.signal,
      });

      if (!response.ok) {
        lastError = new Error(`DuckDuckGo returned HTTP ${response.status}`);
        continue;
      }

      const html = await response.text();
      const parsed = parseDuckDuckGoHtml(html, options.maxResults);
      if (parsed.length > 0) {
        return parsed;
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  if (lastError) {
    throw lastError;
  }
  return [];
}

interface TavilyResultItem {
  title?: unknown;
  url?: unknown;
  content?: unknown;
}

interface TavilyApiResponse {
  results?: unknown;
}

export async function queryTavily(
  apiKey: string,
  options: SearchQueryOptions,
): Promise<SearchResultItem[]> {
  if (!apiKey.trim()) {
    throw new Error("Tavily API key is not configured");
  }

  const response = await options.fetchFn("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": options.userAgent,
    },
    body: JSON.stringify({
      api_key: apiKey,
      query: options.query,
      max_results: options.maxResults,
      search_depth: "basic",
      include_answer: false,
    }),
    signal: options.signal,
  });

  if (!response.ok) {
    throw new Error(`Tavily API returned HTTP ${response.status}`);
  }

  const payload = (await response.json()) as TavilyApiResponse;
  if (!payload || !Array.isArray(payload.results)) {
    throw new Error("Tavily API returned invalid JSON payload");
  }

  const items: SearchResultItem[] = [];
  for (const raw of payload.results as TavilyResultItem[]) {
    if (items.length >= options.maxResults) break;
    const url = typeof raw.url === "string" ? raw.url.trim() : "";
    if (!url) continue;
    const title =
      typeof raw.title === "string" && raw.title.trim().length > 0
        ? raw.title.trim()
        : url;
    const snippet =
      typeof raw.content === "string"
        ? raw.content.replace(/\s+/g, " ").trim()
        : "";
    items.push({
      title,
      url,
      snippet,
      engine: "tavily",
    });
  }

  return items;
}
