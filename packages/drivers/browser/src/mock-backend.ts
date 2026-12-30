import type { BrowserFrame } from "@zzz/shared";
import {
  isHiddenStyleString,
  type BrowserBackend,
  type ExtractTextOptions,
  type NavigateOptions,
  type PageSnapshot,
  type SnapshotElement,
  type SnapshotOptions,
  type TypeOptions,
} from "./types.js";

export interface MockDomNode {
  tag: string;
  role?: string;
  name?: string;
  text?: string;
  type?: string;
  placeholder?: string;
  value?: string;
  href?: string;
  disabled?: boolean;
  interactive?: boolean;
  hidden?: boolean;
  ariaHidden?: boolean;
  style?: string;
  visible?: boolean;
  onClickNavigateTo?: string;
  onSubmitNavigateTo?: string;
}

export interface MockPage {
  url: string;
  title: string;
  nodes: MockDomNode[];
  screenshotBase64?: string;
  onSubmitNavigateTo?: string;
}

export interface MockBrowserAction {
  type: "navigate" | "snapshot" | "click" | "type" | "submit" | "extract_text";
  url: string;
  index?: number;
  text?: string;
  timestamp: string;
}

export interface MockBrowserBackendOptions {
  pages?: Record<string, MockPage>;
  initialUrl?: string;
  defaultScreenshotBase64?: string;
}

const INTERACTIVE_TAGS = new Set(["a", "button", "input", "textarea", "select"]);
const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "checkbox",
  "radio",
  "menuitem",
  "tab",
]);
const SKIP_TEXT_TAGS = new Set(["script", "style", "noscript", "template", "iframe", "svg"]);

// Minimal base64 stub representing a JPEG frame for deterministic tests
const DEFAULT_MOCK_JPEG_BASE64 = "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

function isMockNodeHidden(node: MockDomNode): boolean {
  if (node.hidden === true) return true;
  if (node.ariaHidden === true) return true;
  if (node.visible === false) return true;
  if (node.tag.toLowerCase() === "input" && node.type?.toLowerCase() === "hidden") {
    return true;
  }
  if (isHiddenStyleString(node.style)) return true;
  return false;
}

function isMockNodeInteractive(node: MockDomNode): boolean {
  if (node.interactive !== undefined) return node.interactive;
  const tag = node.tag.toLowerCase();
  if (INTERACTIVE_TAGS.has(tag)) return true;
  if (node.role && INTERACTIVE_ROLES.has(node.role.toLowerCase())) return true;
  return false;
}

export class MockBrowserBackend implements BrowserBackend {
  private readonly pages = new Map<string, MockPage>();
  private readonly defaultScreenshotBase64: string;
  private currentPage: MockPage | null = null;
  private indexedNodes = new Map<number, { element: SnapshotElement; node: MockDomNode }>();
  readonly actions: MockBrowserAction[] = [];

  constructor(options?: MockBrowserBackendOptions) {
    this.defaultScreenshotBase64 =
      options?.defaultScreenshotBase64 ?? DEFAULT_MOCK_JPEG_BASE64;
    if (options?.pages) {
      for (const [url, page] of Object.entries(options.pages)) {
        this.pages.set(url, {
          ...page,
          nodes: page.nodes.map((n) => ({ ...n })),
        });
      }
    }
    if (options?.initialUrl) {
      const found = this.pages.get(options.initialUrl);
      if (found) {
        this.currentPage = found;
      }
    }
  }

  setPage(page: MockPage): void {
    this.pages.set(page.url, {
      ...page,
      nodes: page.nodes.map((n) => ({ ...n })),
    });
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async getCurrentUrl(): Promise<string> {
    return this.currentPage?.url ?? "about:blank";
  }

  async getTitle(): Promise<string> {
    return this.currentPage?.title ?? "";
  }

  async navigate(
    url: string,
    _options?: NavigateOptions,
  ): Promise<{ url: string; title: string }> {
    const existing = this.pages.get(url);
    if (existing) {
      this.currentPage = existing;
    } else {
      this.currentPage = {
        url,
        title: `Mock Page (${url})`,
        nodes: [],
      };
      this.pages.set(url, this.currentPage);
    }

    this.indexedNodes.clear();
    this.actions.push({
      type: "navigate",
      url: this.currentPage.url,
      timestamp: new Date().toISOString(),
    });

    return {
      url: this.currentPage.url,
      title: this.currentPage.title,
    };
  }

  async snapshot(options?: SnapshotOptions): Promise<PageSnapshot> {
    if (!this.currentPage) {
      throw new Error("No page is loaded. Call browser_navigate first.");
    }

    const maxElements = options?.maxElements ?? 100;
    const elements: SnapshotElement[] = [];
    this.indexedNodes.clear();

    let idx = 0;
    for (const node of this.currentPage.nodes) {
      if (elements.length >= maxElements) break;
      if (isMockNodeHidden(node)) continue;
      if (!isMockNodeInteractive(node)) continue;

      idx += 1;
      const tag = node.tag.toLowerCase();
      const role = node.role ?? (tag === "a" ? "link" : tag);
      const name = (node.name ?? node.text ?? node.placeholder ?? "").trim();
      const element: SnapshotElement = {
        index: idx,
        tag,
        role,
        name,
        type: node.type,
        placeholder: node.placeholder,
        value: node.type?.toLowerCase() === "password" ? undefined : node.value,
        href: node.href,
        disabled: node.disabled,
      };
      elements.push(element);
      this.indexedNodes.set(idx, { element, node });
    }

    this.actions.push({
      type: "snapshot",
      url: this.currentPage.url,
      timestamp: new Date().toISOString(),
    });

    return {
      url: this.currentPage.url,
      title: this.currentPage.title,
      elements,
    };
  }

  async click(
    index: number,
  ): Promise<{ url: string; title: string; element?: SnapshotElement }> {
    if (!this.currentPage) {
      throw new Error("No page is loaded. Call browser_navigate first.");
    }
    const entry = this.indexedNodes.get(index);
    if (!entry) {
      throw new Error(`Snapshot element [${index}] not found. Run browser_snapshot first.`);
    }
    if (entry.node.disabled) {
      throw new Error(`Element [${index}] is disabled.`);
    }

    this.actions.push({
      type: "click",
      url: this.currentPage.url,
      index,
      timestamp: new Date().toISOString(),
    });

    const targetUrl = entry.node.onClickNavigateTo ?? entry.node.href;
    if (targetUrl) {
      const nextPage = this.pages.get(targetUrl) ?? {
        url: targetUrl,
        title: `Mock Page (${targetUrl})`,
        nodes: [],
      };
      this.currentPage = nextPage;
      this.indexedNodes.clear();
    }

    return {
      url: this.currentPage.url,
      title: this.currentPage.title,
      element: entry.element,
    };
  }

  async type(
    index: number,
    text: string,
    options?: TypeOptions,
  ): Promise<{ url: string; title: string; element?: SnapshotElement }> {
    if (!this.currentPage) {
      throw new Error("No page is loaded. Call browser_navigate first.");
    }
    const entry = this.indexedNodes.get(index);
    if (!entry) {
      throw new Error(`Snapshot element [${index}] not found. Run browser_snapshot first.`);
    }
    if (entry.node.disabled) {
      throw new Error(`Element [${index}] is disabled.`);
    }

    if (options?.clearFirst !== false) {
      entry.node.value = text;
    } else {
      entry.node.value = `${entry.node.value ?? ""}${text}`;
    }
    if (entry.node.type?.toLowerCase() !== "password") {
      entry.element.value = entry.node.value;
    }

    this.actions.push({
      type: "type",
      url: this.currentPage.url,
      index,
      text,
      timestamp: new Date().toISOString(),
    });

    if (options?.pressEnter && this.currentPage.onSubmitNavigateTo) {
      const next = this.pages.get(this.currentPage.onSubmitNavigateTo) ?? {
        url: this.currentPage.onSubmitNavigateTo,
        title: `Mock Page (${this.currentPage.onSubmitNavigateTo})`,
        nodes: [],
      };
      this.currentPage = next;
      this.indexedNodes.clear();
    }

    return {
      url: this.currentPage.url,
      title: this.currentPage.title,
      element: entry.element,
    };
  }

  async submit(
    index?: number,
  ): Promise<{ url: string; title: string; element?: SnapshotElement }> {
    if (!this.currentPage) {
      throw new Error("No page is loaded. Call browser_navigate first.");
    }

    let element: SnapshotElement | undefined;
    let redirectUrl = this.currentPage.onSubmitNavigateTo;

    if (index !== undefined) {
      const entry = this.indexedNodes.get(index);
      if (!entry) {
        throw new Error(`Snapshot element [${index}] not found. Run browser_snapshot first.`);
      }
      element = entry.element;
      redirectUrl = entry.node.onSubmitNavigateTo ?? entry.node.onClickNavigateTo ?? redirectUrl;
    }

    this.actions.push({
      type: "submit",
      url: this.currentPage.url,
      index,
      timestamp: new Date().toISOString(),
    });

    if (redirectUrl) {
      const next = this.pages.get(redirectUrl) ?? {
        url: redirectUrl,
        title: `Mock Page (${redirectUrl})`,
        nodes: [],
      };
      this.currentPage = next;
      this.indexedNodes.clear();
    }

    return {
      url: this.currentPage.url,
      title: this.currentPage.title,
      element,
    };
  }

  async extractText(
    options?: ExtractTextOptions,
  ): Promise<{ url: string; title: string; text: string; truncated: boolean }> {
    if (!this.currentPage) {
      throw new Error("No page is loaded. Call browser_navigate first.");
    }

    const maxChars = options?.maxChars ?? 16_000;
    const lines: string[] = [];

    for (const node of this.currentPage.nodes) {
      if (SKIP_TEXT_TAGS.has(node.tag.toLowerCase())) continue;
      if (isMockNodeHidden(node)) continue;
      const content = (node.text ?? node.name ?? "").replace(/\s+/g, " ").trim();
      if (content) {
        lines.push(content);
      }
    }

    const fullText = lines.join("\n").trim();
    const truncated = fullText.length > maxChars;

    this.actions.push({
      type: "extract_text",
      url: this.currentPage.url,
      timestamp: new Date().toISOString(),
    });

    return {
      url: this.currentPage.url,
      title: this.currentPage.title,
      text: truncated ? fullText.slice(0, maxChars) : fullText,
      truncated,
    };
  }

  async captureFrame(highlightedElementIndex?: number): Promise<BrowserFrame | null> {
    if (!this.currentPage) return null;
    return {
      url: this.currentPage.url,
      title: this.currentPage.title,
      screenshotBase64: this.currentPage.screenshotBase64 ?? this.defaultScreenshotBase64,
      timestamp: new Date().toISOString(),
      highlightedElementIndex,
    };
  }

  async dispose(): Promise<void> {
    this.indexedNodes.clear();
    this.currentPage = null;
  }
}
