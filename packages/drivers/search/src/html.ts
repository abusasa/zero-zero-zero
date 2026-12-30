const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const STRIP_ENTIRE_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "iframe",
  "svg",
  "canvas",
  "object",
  "embed",
  "head",
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "(c)",
  reg: "(R)",
  trade: "(TM)",
  hellip: "...",
  middot: "*",
  bull: "*",
  laquo: "<<",
  raquo: ">>",
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  mdash: "-",
  ndash: "-",
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith("#x")) {
      const code = Number.parseInt(lower.slice(2), 16);
      if (!Number.isNaN(code) && code > 0 && code <= 0x10ffff) {
        if (code === 0x2014 || code === 0x2013) return "-";
        return String.fromCodePoint(code);
      }
      return match;
    }
    if (lower.startsWith("#")) {
      const code = Number.parseInt(lower.slice(1), 10);
      if (!Number.isNaN(code) && code > 0 && code <= 0x10ffff) {
        if (code === 0x2014 || code === 0x2013) return "-";
        return String.fromCodePoint(code);
      }
      return match;
    }
    return NAMED_ENTITIES[lower] ?? match;
  });
}

function getAttribute(attrString: string, attrName: string): string | null {
  const pattern = new RegExp(
    `(?:^|\\s)${attrName}\\s*(?:=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + "`" + `]+)))?(?=$|\\s)`,
    "i",
  );
  const match = pattern.exec(attrString);
  if (!match) return null;
  if (match[1] !== undefined) return match[1];
  if (match[2] !== undefined) return match[2];
  if (match[3] !== undefined) return match[3];
  return "";
}

function hasBooleanAttribute(attrString: string, attrName: string): boolean {
  const pattern = new RegExp(`(?:^|\\s)${attrName}(?=\\s|=|$)`, "i");
  return pattern.test(attrString);
}

export function isHiddenStyle(styleValue: string): boolean {
  const normalized = styleValue.toLowerCase().replace(/\s+/g, " ");
  if (/display\s*:\s*none\b/.test(normalized)) return true;
  if (/visibility\s*:\s*(hidden|collapse)\b/.test(normalized)) return true;
  if (/opacity\s*:\s*0(?:\.0+)?(?:\s*!important)?(?:\s*;|\s*$)/.test(normalized)) return true;
  if (/font-size\s*:\s*0(?:\.0+)?(?:px|em|rem|pt|%)?(?:\s*!important)?(?:\s*;|\s*$)/.test(normalized)) {
    return true;
  }
  if (/color\s*:\s*transparent\b/.test(normalized)) return true;
  if (/clip-path\s*:\s*inset\s*\(\s*100%/.test(normalized)) return true;
  if (/clip\s*:\s*rect\s*\(\s*0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?\s*\)/.test(normalized)) {
    return true;
  }
  if (/(?:left|top)\s*:\s*-\d{3,}px/.test(normalized)) return true;
  return false;
}

export function isHiddenElement(tagName: string, attrString: string): boolean {
  if (!attrString.trim()) return false;
  const tag = tagName.toLowerCase();

  if (hasBooleanAttribute(attrString, "hidden")) {
    const val = getAttribute(attrString, "hidden");
    if (val === "" || val?.toLowerCase() !== "false") {
      return true;
    }
  }

  const ariaHidden = getAttribute(attrString, "aria-hidden");
  if (ariaHidden !== null && ariaHidden.trim().toLowerCase() === "true") {
    return true;
  }

  if (tag === "input") {
    const inputType = getAttribute(attrString, "type");
    if (inputType !== null && inputType.trim().toLowerCase() === "hidden") {
      return true;
    }
  }

  const style = getAttribute(attrString, "style");
  if (style !== null && isHiddenStyle(style)) {
    return true;
  }

  const classAttr = getAttribute(attrString, "class");
  if (classAttr !== null) {
    const tokens = classAttr.toLowerCase().split(/\s+/);
    if (
      tokens.includes("sr-only") ||
      tokens.includes("visually-hidden") ||
      tokens.includes("d-none") ||
      tokens.includes("screen-reader-text")
    ) {
      return true;
    }
  }

  return false;
}

export function extractHtmlTitle(rawHtml: string): string {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(rawHtml);
  if (!match || !match[1]) return "";
  return decodeHtmlEntities(match[1].replace(/\s+/g, " ").trim());
}

export interface SanitizeHtmlResult {
  html: string;
  strippedHiddenCount: number;
}

export function stripDangerousAndHiddenHtml(rawHtml: string): SanitizeHtmlResult {
  // Remove HTML comments first so commented tags do not confuse tag scanning
  const withoutComments = rawHtml.replace(/<!--[\s\S]*?-->/g, "");

  // Remove raw-text tags that may contain arbitrary < characters (script/style/etc.)
  const withoutRawTags = withoutComments.replace(
    /<(script|style|noscript|template|iframe|svg|canvas|object|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
    "",
  );

  const tagRegex = /<(\/?)([a-z][a-z0-9:-]*)(\s[^>]*?)?(\/?)>/gi;
  let result = "";
  let lastIndex = 0;
  let strippedHiddenCount = 0;

  // Stack tracking skipped subtrees: { tagName, depth }
  let skipStack: { tag: string; depth: number } | null = null;

  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(withoutRawTags)) !== null) {
    const fullMatch = match[0];
    const isClosing = match[1] === "/";
    const tagName = (match[2] ?? "").toLowerCase();
    const attrString = match[3] ?? "";
    const isSelfClosing = match[4] === "/" || VOID_TAGS.has(tagName);
    const matchStart = match.index;

    if (!skipStack) {
      result += withoutRawTags.slice(lastIndex, matchStart);
    }

    if (skipStack) {
      if (!isClosing && !isSelfClosing && tagName === skipStack.tag) {
        skipStack.depth += 1;
      } else if (isClosing && tagName === skipStack.tag) {
        skipStack.depth -= 1;
        if (skipStack.depth <= 0) {
          skipStack = null;
        }
      }
    } else if (!isClosing) {
      const shouldStrip =
        STRIP_ENTIRE_TAGS.has(tagName) || isHiddenElement(tagName, attrString);
      if (shouldStrip) {
        if (!STRIP_ENTIRE_TAGS.has(tagName)) {
          strippedHiddenCount += 1;
        }
        if (!isSelfClosing) {
          skipStack = { tag: tagName, depth: 1 };
        }
      } else {
        result += fullMatch;
      }
    } else {
      if (!STRIP_ENTIRE_TAGS.has(tagName)) {
        result += fullMatch;
      }
    }

    lastIndex = matchStart + fullMatch.length;
  }

  if (!skipStack) {
    result += withoutRawTags.slice(lastIndex);
  }

  return { html: result, strippedHiddenCount };
}

function resolveSafeHref(rawHref: string, baseUrl?: string): string | null {
  const trimmed = decodeHtmlEntities(rawHref).trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("vbscript:")
  ) {
    return null;
  }
  if (!baseUrl) return trimmed;
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return null;
  }
}

export interface HtmlToMarkdownResult {
  title: string;
  markdown: string;
  strippedHiddenCount: number;
}

export function htmlToMarkdown(rawHtml: string, baseUrl?: string): HtmlToMarkdownResult {
  const title = extractHtmlTitle(rawHtml);
  const { html, strippedHiddenCount } = stripDangerousAndHiddenHtml(rawHtml);

  let text = html;

  // Code blocks
  text = text.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_m, inner: string) => {
    const cleanCode = decodeHtmlEntities(inner.replace(/<[^>]+>/g, "")).trim();
    return `\n\n\`\`\`\n${cleanCode}\n\`\`\`\n\n`;
  });

  // Inline code
  text = text.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_m, inner: string) => {
    const cleanCode = decodeHtmlEntities(inner.replace(/<[^>]+>/g, "")).trim();
    return cleanCode ? `\`${cleanCode}\`` : "";
  });

  // Headings h1..h6
  text = text.replace(
    /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi,
    (_m, level: string, inner: string) => {
      const hashes = "#".repeat(Number(level));
      const heading = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ""))
        .replace(/\s+/g, " ")
        .trim();
      return heading ? `\n\n${hashes} ${heading}\n\n` : "\n\n";
    },
  );

  // Links
  text = text.replace(
    /<a\b([^>]*)>([\s\S]*?)<\/a>/gi,
    (_m, attrs: string, inner: string) => {
      const label = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ""))
        .replace(/\s+/g, " ")
        .trim();
      const rawHref = getAttribute(attrs, "href");
      if (!label) return "";
      if (!rawHref) return label;
      const resolved = resolveSafeHref(rawHref, baseUrl);
      if (!resolved) return label;
      return `[${label}](${resolved})`;
    },
  );

  // Emphasis
  text = text.replace(
    /<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi,
    (_m, inner: string) => {
      const content = inner.replace(/<[^>]+>/g, "").trim();
      return content ? `**${content}**` : "";
    },
  );
  text = text.replace(
    /<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi,
    (_m, inner: string) => {
      const content = inner.replace(/<[^>]+>/g, "").trim();
      return content ? `*${content}*` : "";
    },
  );

  // Blockquotes
  text = text.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner: string) => {
    const clean = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ""))
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => `> ${line}`)
      .join("\n");
    return clean ? `\n\n${clean}\n\n` : "\n\n";
  });

  // List items
  text = text.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner: string) => {
    const clean = inner.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    return clean ? `\n- ${clean}` : "";
  });

  // Line breaks and horizontal rules
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<hr\s*\/?>/gi, "\n\n---\n\n");

  // Block tags become line breaks
  text = text.replace(
    /<\/?(?:p|div|section|article|main|header|footer|nav|aside|ul|ol|table|tr|thead|tbody|tfoot|dl|dt|dd|figure|figcaption)\b[^>]*>/gi,
    "\n",
  );
  text = text.replace(/<\/?(?:td|th)\b[^>]*>/gi, " | ");

  // Strip any remaining HTML tags
  text = text.replace(/<[^>]+>/g, "");

  // Decode entities
  text = decodeHtmlEntities(text);

  // Normalize lines and whitespace
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim());

  const collapsed: string[] = [];
  let blankCount = 0;
  for (const line of lines) {
    if (line.length === 0) {
      blankCount += 1;
      if (blankCount <= 1 && collapsed.length > 0) {
        collapsed.push("");
      }
    } else {
      blankCount = 0;
      collapsed.push(line);
    }
  }

  const markdown = collapsed.join("\n").trim();
  return { title, markdown, strippedHiddenCount };
}
