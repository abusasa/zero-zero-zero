export const SEARCH_DRIVER_VERSION = "0.1.0";

export {
  SearchDriver,
  createSearchDriver,
  type SearchDriverConfig,
} from "./driver.js";

export {
  querySearxng,
  queryDuckDuckGo,
  queryTavily,
  parseDuckDuckGoHtml,
  type SearchProviderName,
  type SearchResultItem,
  type SearchQueryOptions,
} from "./providers.js";

export {
  htmlToMarkdown,
  stripDangerousAndHiddenHtml,
  extractHtmlTitle,
  decodeHtmlEntities,
  isHiddenElement,
  isHiddenStyle,
  type HtmlToMarkdownResult,
  type SanitizeHtmlResult,
} from "./html.js";
