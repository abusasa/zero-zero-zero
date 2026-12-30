import type { BrowserFrame } from "@zzz/shared";
import type {
  BrowserBackend,
  ExtractTextOptions,
  NavigateOptions,
  PageSnapshot,
  SnapshotElement,
  SnapshotOptions,
  TypeOptions,
} from "./types.js";

export interface PlaywrightLocatorLike {
  click(options?: { timeout?: number }): Promise<void>;
  fill(value: string, options?: { timeout?: number }): Promise<void>;
  type(text: string, options?: { timeout?: number }): Promise<void>;
  press(key: string, options?: { timeout?: number }): Promise<void>;
  count(): Promise<number>;
}

export interface PlaywrightPageLike {
  url(): string;
  title(): Promise<string>;
  goto(
    url: string,
    options?: { waitUntil?: "load" | "domcontentloaded" | "networkidle"; timeout?: number },
  ): Promise<unknown>;
  locator(selector: string): PlaywrightLocatorLike;
  evaluate<T>(pageFunction: string, arg?: unknown): Promise<T>;
  screenshot(options?: { type?: "jpeg" | "png"; quality?: number }): Promise<Buffer>;
  close(): Promise<void>;
}

export interface PlaywrightContextLike {
  newPage(): Promise<PlaywrightPageLike>;
  close(): Promise<void>;
}

export interface PlaywrightBrowserLike {
  newContext(options?: {
    viewport?: { width: number; height: number };
    userAgent?: string;
  }): Promise<PlaywrightContextLike>;
  close(): Promise<void>;
}

export interface PlaywrightModuleLike {
  chromium: {
    launch(options?: { headless?: boolean }): Promise<PlaywrightBrowserLike>;
  };
}

export interface PlaywrightBackendOptions {
  headless?: boolean;
  viewport?: { width: number; height: number };
  defaultTimeoutMs?: number;
  screenshotQuality?: number;
  userAgent?: string;
  playwrightLoader?: () => Promise<PlaywrightModuleLike>;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_VIEWPORT = { width: 1280, height: 800 };
const DEFAULT_SCREENSHOT_QUALITY = 70;

const PLAYWRIGHT_MISSING_MESSAGE =
  "Playwright is not installed. Run 'npm install playwright && npx playwright install chromium' to enable live browser automation.";

async function defaultPlaywrightLoader(): Promise<PlaywrightModuleLike> {
  const moduleName = "playwright";
  try {
    const mod = (await import(moduleName)) as unknown as PlaywrightModuleLike;
    if (!mod || !mod.chromium || typeof mod.chromium.launch !== "function") {
      throw new Error(PLAYWRIGHT_MISSING_MESSAGE);
    }
    return mod;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`${PLAYWRIGHT_MISSING_MESSAGE} (${detail})`);
  }
}

const SNAPSHOT_BROWSER_SCRIPT = `(maxElements) => {
  const interactiveSelector = [
    'a[href]',
    'button',
    'input',
    'textarea',
    'select',
    '[role="button"]',
    '[role="link"]',
    '[role="textbox"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="menuitem"]',
    '[role="tab"]',
    '[contenteditable="true"]'
  ].join(',');

  document.querySelectorAll('[data-zzz-idx]').forEach((node) => {
    node.removeAttribute('data-zzz-idx');
  });

  const isVisible = (el) => {
    if (!el || el.nodeType !== 1) return false;
    if (el.tagName.toLowerCase() === 'input' && (el.getAttribute('type') || '').toLowerCase() === 'hidden') {
      return false;
    }
    if (el.closest('[hidden], [aria-hidden="true"], [inert]')) {
      return false;
    }
    const style = window.getComputedStyle(el);
    if (!style) return false;
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      return false;
    }
    if (Number.parseFloat(style.opacity || '1') === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    return true;
  };

  const candidates = Array.from(document.querySelectorAll(interactiveSelector));
  const elements = [];
  let idx = 0;

  for (const el of candidates) {
    if (elements.length >= maxElements) break;
    if (!isVisible(el)) continue;

    idx += 1;
    el.setAttribute('data-zzz-idx', String(idx));

    const tag = el.tagName.toLowerCase();
    const explicitRole = (el.getAttribute('role') || '').trim().toLowerCase();
    const role = explicitRole || (tag === 'a' ? 'link' : tag);
    const ariaLabel = (el.getAttribute('aria-label') || '').trim();
    const placeholder = (el.getAttribute('placeholder') || '').trim();
    const titleAttr = (el.getAttribute('title') || '').trim();
    const text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
    const name = (ariaLabel || text || placeholder || titleAttr || el.getAttribute('name') || '').slice(0, 120);
    const inputType = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : undefined;
    const rawValue = 'value' in el && typeof el.value === 'string' ? el.value : undefined;
    const href = tag === 'a' ? el.href || el.getAttribute('href') || undefined : undefined;
    const disabled = Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true');

    elements.push({
      index: idx,
      tag,
      role,
      name,
      type: inputType,
      placeholder: placeholder || undefined,
      value: inputType === 'password' ? undefined : rawValue || undefined,
      href,
      disabled: disabled || undefined
    });
  }

  return elements;
}`;

const EXTRACT_VISIBLE_TEXT_SCRIPT = `() => {
  const skipTags = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'svg', 'canvas']);
  const isNodeHidden = (el) => {
    if (!el || el.nodeType !== 1) return false;
    if (skipTags.has(el.tagName.toLowerCase())) return true;
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('inert')) {
      return true;
    }
    const style = window.getComputedStyle(el);
    if (!style) return false;
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      return true;
    }
    if (Number.parseFloat(style.opacity || '1') === 0) return true;
    if (Number.parseFloat(style.fontSize || '12') === 0) return true;
    return false;
  };

  const parts = [];
  const walk = (node) => {
    if (node.nodeType === 3) {
      const value = (node.nodeValue || '').replace(/\\s+/g, ' ').trim();
      if (value) parts.push(value);
      return;
    }
    if (node.nodeType !== 1) return;
    if (isNodeHidden(node)) return;
    for (const child of node.childNodes) {
      walk(child);
    }
  };

  if (document.body) {
    walk(document.body);
  }
  return parts.join('\\n').trim();
}`;

const HIGHLIGHT_ELEMENT_SCRIPT = `(idx) => {
  document.querySelectorAll('[data-zzz-highlight]').forEach((node) => {
    node.style.outline = node.getAttribute('data-zzz-prev-outline') || '';
    node.removeAttribute('data-zzz-prev-outline');
    node.removeAttribute('data-zzz-highlight');
  });
  if (typeof idx === 'number' && idx > 0) {
    const target = document.querySelector('[data-zzz-idx="' + idx + '"]');
    if (target) {
      target.setAttribute('data-zzz-prev-outline', target.style.outline || '');
      target.setAttribute('data-zzz-highlight', '1');
      target.style.outline = '3px solid #ef4444';
    }
  }
}`;

const SUBMIT_FORM_SCRIPT = `(idx) => {
  if (typeof idx === 'number' && idx > 0) {
    const target = document.querySelector('[data-zzz-idx="' + idx + '"]');
    if (!target) return false;
    if (target.form && typeof target.form.requestSubmit === 'function') {
      target.form.requestSubmit(target.tagName.toLowerCase() === 'button' || target.type === 'submit' ? target : undefined);
      return true;
    }
    target.click();
    return true;
  }
  const active = document.activeElement;
  if (active && active.form && typeof active.form.requestSubmit === 'function') {
    active.form.requestSubmit();
    return true;
  }
  const firstForm = document.querySelector('form');
  if (firstForm && typeof firstForm.requestSubmit === 'function') {
    firstForm.requestSubmit();
    return true;
  }
  return false;
}`;

export class PlaywrightBackend implements BrowserBackend {
  private readonly headless: boolean;
  private readonly viewport: { width: number; height: number };
  private readonly defaultTimeoutMs: number;
  private readonly screenshotQuality: number;
  private readonly userAgent?: string;
  private readonly loader: () => Promise<PlaywrightModuleLike>;

  private browser: PlaywrightBrowserLike | null = null;
  private context: PlaywrightContextLike | null = null;
  private page: PlaywrightPageLike | null = null;
  private lastElements: SnapshotElement[] = [];

  constructor(options?: PlaywrightBackendOptions) {
    this.headless = options?.headless ?? true;
    this.viewport = options?.viewport ?? DEFAULT_VIEWPORT;
    this.defaultTimeoutMs = options?.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.screenshotQuality = options?.screenshotQuality ?? DEFAULT_SCREENSHOT_QUALITY;
    this.userAgent = options?.userAgent;
    this.loader = options?.playwrightLoader ?? defaultPlaywrightLoader;
  }

  async isAvailable(): Promise<boolean> {
    try {
      await this.loader();
      return true;
    } catch {
      return false;
    }
  }

  private async ensurePage(): Promise<PlaywrightPageLike> {
    if (this.page) return this.page;
    const pw = await this.loader();
    this.browser = await pw.chromium.launch({ headless: this.headless });
    this.context = await this.browser.newContext({
      viewport: this.viewport,
      userAgent: this.userAgent,
    });
    this.page = await this.context.newPage();
    return this.page;
  }

  async getCurrentUrl(): Promise<string> {
    return this.page ? this.page.url() : "about:blank";
  }

  async getTitle(): Promise<string> {
    return this.page ? await this.page.title() : "";
  }

  async navigate(
    url: string,
    options?: NavigateOptions,
  ): Promise<{ url: string; title: string }> {
    const page = await this.ensurePage();
    await page.goto(url, {
      waitUntil: options?.waitUntil ?? "domcontentloaded",
      timeout: options?.timeoutMs ?? this.defaultTimeoutMs,
    });
    this.lastElements = [];
    return {
      url: page.url(),
      title: await page.title(),
    };
  }

  async snapshot(options?: SnapshotOptions): Promise<PageSnapshot> {
    const page = await this.ensurePage();
    const maxElements = options?.maxElements ?? 100;
    const elements = await page.evaluate<SnapshotElement[]>(
      SNAPSHOT_BROWSER_SCRIPT,
      maxElements,
    );
    this.lastElements = elements;
    return {
      url: page.url(),
      title: await page.title(),
      elements,
    };
  }

  async click(
    index: number,
  ): Promise<{ url: string; title: string; element?: SnapshotElement }> {
    const page = await this.ensurePage();
    const locator = page.locator(`[data-zzz-idx="${index}"]`);
    const count = await locator.count();
    if (count === 0) {
      throw new Error(`Snapshot element [${index}] not found. Run browser_snapshot first.`);
    }
    const element = this.lastElements.find((el) => el.index === index);
    await locator.click({ timeout: this.defaultTimeoutMs });
    return {
      url: page.url(),
      title: await page.title(),
      element,
    };
  }

  async type(
    index: number,
    text: string,
    options?: TypeOptions,
  ): Promise<{ url: string; title: string; element?: SnapshotElement }> {
    const page = await this.ensurePage();
    const locator = page.locator(`[data-zzz-idx="${index}"]`);
    const count = await locator.count();
    if (count === 0) {
      throw new Error(`Snapshot element [${index}] not found. Run browser_snapshot first.`);
    }
    const element = this.lastElements.find((el) => el.index === index);
    if (options?.clearFirst !== false) {
      await locator.fill(text, { timeout: this.defaultTimeoutMs });
    } else {
      await locator.type(text, { timeout: this.defaultTimeoutMs });
    }
    if (options?.pressEnter) {
      await locator.press("Enter", { timeout: this.defaultTimeoutMs });
    }
    return {
      url: page.url(),
      title: await page.title(),
      element,
    };
  }

  async submit(
    index?: number,
  ): Promise<{ url: string; title: string; element?: SnapshotElement }> {
    const page = await this.ensurePage();
    const element =
      index !== undefined
        ? this.lastElements.find((el) => el.index === index)
        : undefined;
    const submitted = await page.evaluate<boolean>(SUBMIT_FORM_SCRIPT, index ?? null);
    if (!submitted) {
      throw new Error(
        index !== undefined
          ? `Could not submit element [${index}]. Run browser_snapshot first.`
          : "No active or visible form found to submit on this page.",
      );
    }
    return {
      url: page.url(),
      title: await page.title(),
      element,
    };
  }

  async extractText(
    options?: ExtractTextOptions,
  ): Promise<{ url: string; title: string; text: string; truncated: boolean }> {
    const page = await this.ensurePage();
    const maxChars = options?.maxChars ?? 16_000;
    const rawText = await page.evaluate<string>(EXTRACT_VISIBLE_TEXT_SCRIPT);
    const truncated = rawText.length > maxChars;
    return {
      url: page.url(),
      title: await page.title(),
      text: truncated ? rawText.slice(0, maxChars) : rawText,
      truncated,
    };
  }

  async captureFrame(highlightedElementIndex?: number): Promise<BrowserFrame | null> {
    if (!this.page) return null;
    try {
      if (highlightedElementIndex !== undefined) {
        await this.page.evaluate(HIGHLIGHT_ELEMENT_SCRIPT, highlightedElementIndex);
      }
      const buffer = await this.page.screenshot({
        type: "jpeg",
        quality: this.screenshotQuality,
      });
      if (highlightedElementIndex !== undefined) {
        await this.page.evaluate(HIGHLIGHT_ELEMENT_SCRIPT, null);
      }
      return {
        url: this.page.url(),
        title: await this.page.title(),
        screenshotBase64: buffer.toString("base64"),
        timestamp: new Date().toISOString(),
        highlightedElementIndex,
      };
    } catch {
      return null;
    }
  }

  async dispose(): Promise<void> {
    const page = this.page;
    const context = this.context;
    const browser = this.browser;
    this.page = null;
    this.context = null;
    this.browser = null;
    this.lastElements = [];

    if (page) {
      try {
        await page.close();
      } catch {
        // ignore close errors during teardown
      }
    }
    if (context) {
      try {
        await context.close();
      } catch {
        // ignore close errors during teardown
      }
    }
    if (browser) {
      try {
        await browser.close();
      } catch {
        // ignore close errors during teardown
      }
    }
  }
}
