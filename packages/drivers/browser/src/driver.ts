import { z } from "zod";
import {
  assertSafePublicUrl,
  type BrowserFrame,
  type DriverCategory,
  type ToolCallRequest,
  type ToolDefinition,
  type ToolDriver,
  type ToolExecutionContext,
  type ToolExecutionResult,
  type ToolPreview,
} from "@zzz/shared";
import {
  PlaywrightBackend,
  type PlaywrightBackendOptions,
} from "./playwright-backend.js";
import {
  detectSensitiveAction,
  formatSnapshotElement,
  formatSnapshotText,
  isPasswordField,
  type BrowserBackend,
  type SnapshotElement,
} from "./types.js";

const NavigateArgsSchema = z.object({
  url: z.string().trim().min(1, "URL must not be empty"),
  waitUntil: z.enum(["load", "domcontentloaded", "networkidle"]).default("domcontentloaded"),
});

const SnapshotArgsSchema = z.object({
  maxElements: z.number().int().min(1).max(300).default(100),
});

const ClickArgsSchema = z.object({
  index: z.number().int().min(1, "Element index must be a positive integer"),
});

const TypeArgsSchema = z.object({
  index: z.number().int().min(1, "Element index must be a positive integer"),
  text: z.string(),
  clearFirst: z.boolean().default(true),
  pressEnter: z.boolean().default(false),
});

const SubmitArgsSchema = z.object({
  index: z.number().int().min(1).optional(),
});

const ExtractTextArgsSchema = z.object({
  maxChars: z.number().int().min(200).max(50_000).default(16_000),
});

export interface BrowserDriverConfig {
  backend?: BrowserBackend;
  playwrightOptions?: PlaywrightBackendOptions;
  allowedDomains?: string[];
  blockedDomains?: string[];
  defaultTimeoutMs?: number;
}

export class BrowserDriver implements ToolDriver {
  readonly id = "browser";
  readonly category: DriverCategory = "browser";
  readonly displayName = "Browser Automation";

  private readonly backend: BrowserBackend;
  private allowedDomains: string[];
  private blockedDomains: string[];
  private readonly defaultTimeoutMs: number;
  private cachedSnapshot: Map<number, SnapshotElement> = new Map();
  private cachedUrl = "about:blank";

  constructor(config?: BrowserDriverConfig) {
    this.backend = config?.backend ?? new PlaywrightBackend(config?.playwrightOptions);
    this.allowedDomains = [...(config?.allowedDomains ?? [])];
    this.blockedDomains = [...(config?.blockedDomains ?? [])];
    this.defaultTimeoutMs = config?.defaultTimeoutMs ?? 15_000;
  }

  updateConfig(patch: { allowedDomains?: string[]; blockedDomains?: string[] }): void {
    if (patch.allowedDomains !== undefined) {
      this.allowedDomains = [...patch.allowedDomains];
    }
    if (patch.blockedDomains !== undefined) {
      this.blockedDomains = [...patch.blockedDomains];
    }
  }

  async isAvailable(): Promise<boolean> {
    return this.backend.isAvailable();
  }

  async listTools(): Promise<ToolDefinition[]> {
    return [
      {
        name: "browser_navigate",
        driver: "browser",
        description:
          "Navigate the browser to a public http or https URL after validating SSRF and domain policies.",
        defaultRisk: "LOW",
        mutating: false,
        supportsPreview: false,
        inputSchema: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "Public http or https URL to visit",
            },
            waitUntil: {
              type: "string",
              enum: ["load", "domcontentloaded", "networkidle"],
              default: "domcontentloaded",
            },
          },
          required: ["url"],
        },
      },
      {
        name: "browser_snapshot",
        driver: "browser",
        description:
          "Capture a numbered interactive DOM/Accessibility snapshot of visible elements, stripping hidden/invisible nodes.",
        defaultRisk: "LOW",
        mutating: false,
        supportsPreview: false,
        inputSchema: {
          type: "object",
          properties: {
            maxElements: {
              type: "integer",
              minimum: 1,
              maximum: 300,
              default: 100,
            },
          },
        },
      },
      {
        name: "browser_click",
        driver: "browser",
        description:
          "Click a visible interactive element identified by its 1-based snapshot index.",
        defaultRisk: "MEDIUM",
        mutating: true,
        supportsPreview: true,
        inputSchema: {
          type: "object",
          properties: {
            index: {
              type: "integer",
              minimum: 1,
              description: "1-based index from browser_snapshot",
            },
          },
          required: ["index"],
        },
      },
      {
        name: "browser_type",
        driver: "browser",
        description:
          "Type text into a visible input or editable element identified by its 1-based snapshot index.",
        defaultRisk: "MEDIUM",
        mutating: true,
        supportsPreview: true,
        inputSchema: {
          type: "object",
          properties: {
            index: {
              type: "integer",
              minimum: 1,
              description: "1-based index from browser_snapshot",
            },
            text: {
              type: "string",
              description: "Text to type into the target field",
            },
            clearFirst: {
              type: "boolean",
              default: true,
            },
            pressEnter: {
              type: "boolean",
              default: false,
            },
          },
          required: ["index", "text"],
        },
      },
      {
        name: "browser_submit",
        driver: "browser",
        description:
          "Submit a form or trigger a submit/publish/pay button on the current page. High-risk action.",
        defaultRisk: "HIGH",
        mutating: true,
        supportsPreview: true,
        inputSchema: {
          type: "object",
          properties: {
            index: {
              type: "integer",
              minimum: 1,
              description: "Optional 1-based snapshot index of the submit/publish/pay element",
            },
          },
        },
      },
      {
        name: "browser_extract_text",
        driver: "browser",
        description:
          "Extract sanitized visible text from the current page, stripping scripts, styles, and hidden nodes.",
        defaultRisk: "LOW",
        mutating: false,
        supportsPreview: false,
        inputSchema: {
          type: "object",
          properties: {
            maxChars: {
              type: "integer",
              minimum: 200,
              maximum: 50000,
              default: 16000,
            },
          },
        },
      },
    ];
  }

  async preview(call: ToolCallRequest): Promise<ToolPreview | null> {
    const currentUrl = (await this.backend.getCurrentUrl()) || this.cachedUrl;

    if (call.toolName === "browser_click") {
      const parsed = ClickArgsSchema.safeParse(call.args);
      if (!parsed.success) return null;
      const { index } = parsed.data;
      const element = this.cachedSnapshot.get(index);
      const formatted = element ? formatSnapshotElement(element) : `[${index}] (unknown element)`;
      const sensitivity = detectSensitiveAction(element, "browser_click");
      const frame = await this.backend.captureFrame(index);

      const flagPrefix = sensitivity.sensitive
        ? `[SENSITIVE: ${sensitivity.reasons.join(", ")}] `
        : "";
      const summary = `${flagPrefix}Click ${formatted} on ${currentUrl}`;

      const details: Record<string, string> = {
        action: "click",
        index: String(index),
        element: formatted,
        role: element?.role ?? "unknown",
        label: element?.name ?? "",
        sensitive: sensitivity.sensitive ? "true" : "false",
      };
      if (sensitivity.sensitive) {
        details.sensitiveReasons = sensitivity.reasons.join(", ");
        details.warning = `Target element matches high-impact action keywords (${sensitivity.reasons.join(", ")}).`;
      }
      if (element?.href) {
        details.href = element.href;
      }

      return {
        summary,
        details,
        targetUrl: element?.href ?? currentUrl,
        screenshotBase64: frame?.screenshotBase64,
      };
    }

    if (call.toolName === "browser_type") {
      const parsed = TypeArgsSchema.safeParse(call.args);
      if (!parsed.success) return null;
      const { index, text, clearFirst, pressEnter } = parsed.data;
      const element = this.cachedSnapshot.get(index);
      const formatted = element ? formatSnapshotElement(element) : `[${index}] (unknown element)`;
      const masked = isPasswordField(element);
      const displayText = masked ? "*".repeat(Math.min(Math.max(text.length, 4), 12)) : text;
      const frame = await this.backend.captureFrame(index);

      const summary = `Type "${displayText}" into ${formatted} on ${currentUrl}`;
      const details: Record<string, string> = {
        action: "type",
        index: String(index),
        element: formatted,
        text: displayText,
        masked: masked ? "true" : "false",
        clearFirst: String(clearFirst),
        pressEnter: String(pressEnter),
      };

      return {
        summary,
        details,
        targetUrl: currentUrl,
        screenshotBase64: frame?.screenshotBase64,
      };
    }

    if (call.toolName === "browser_submit") {
      const parsed = SubmitArgsSchema.safeParse(call.args);
      if (!parsed.success) return null;
      const { index } = parsed.data;
      const element = index !== undefined ? this.cachedSnapshot.get(index) : undefined;
      const formatted = element
        ? formatSnapshotElement(element)
        : index !== undefined
          ? `[${index}] (submit element)`
          : "active form";
      const sensitivity = detectSensitiveAction(element, "browser_submit");
      const frame = await this.backend.captureFrame(index);

      const summary = `[HIGH RISK: ${sensitivity.reasons.join(", ")}] Submit ${formatted} on ${currentUrl}`;
      const details: Record<string, string> = {
        action: "submit",
        target: formatted,
        sensitive: "true",
        sensitiveReasons: sensitivity.reasons.join(", "),
        warning: "Submitting a form or clicking submit/publish/pay can trigger external side effects.",
      };
      if (index !== undefined) {
        details.index = String(index);
      }

      return {
        summary,
        details,
        targetUrl: currentUrl,
        screenshotBase64: frame?.screenshotBase64,
      };
    }

    return null;
  }

  async execute(
    call: ToolCallRequest,
    ctx: ToolExecutionContext,
  ): Promise<ToolExecutionResult> {
    const startMs = Date.now();

    try {
      switch (call.toolName) {
        case "browser_navigate":
          return await this.executeNavigate(call.args, ctx, startMs);
        case "browser_snapshot":
          return await this.executeSnapshot(call.args, ctx, startMs);
        case "browser_click":
          return await this.executeClick(call.args, ctx, startMs);
        case "browser_type":
          return await this.executeType(call.args, ctx, startMs);
        case "browser_submit":
          return await this.executeSubmit(call.args, ctx, startMs);
        case "browser_extract_text":
          return await this.executeExtractText(call.args, ctx, startMs);
        default:
          return {
            ok: false,
            output: null,
            untrustedContent: false,
            error: `Unknown browser tool: ${call.toolName}`,
            durationMs: Date.now() - startMs,
          };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        sourceUrl: this.cachedUrl !== "about:blank" ? this.cachedUrl : undefined,
        error: message,
        durationMs: Date.now() - startMs,
      };
    }
  }

  async dispose(): Promise<void> {
    this.cachedSnapshot.clear();
    this.cachedUrl = "about:blank";
    await this.backend.dispose();
  }

  private validateUrl(rawUrl: string): URL {
    return assertSafePublicUrl(rawUrl, {
      allowDomains: this.allowedDomains,
      blockDomains: this.blockedDomains,
    });
  }

  private async emitFrame(
    ctx: ToolExecutionContext,
    highlightedElementIndex?: number,
  ): Promise<BrowserFrame | null> {
    const frame = await this.backend.captureFrame(highlightedElementIndex);
    if (frame && ctx.onScreenshot) {
      ctx.onScreenshot(frame);
    }
    return frame;
  }

  private async executeNavigate(
    rawArgs: Record<string, unknown>,
    ctx: ToolExecutionContext,
    startMs: number,
  ): Promise<ToolExecutionResult> {
    const parsed = NavigateArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: `Invalid browser_navigate arguments: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        durationMs: Date.now() - startMs,
      };
    }

    const validated = this.validateUrl(parsed.data.url);
    const navResult = await this.backend.navigate(validated.toString(), {
      waitUntil: parsed.data.waitUntil,
      timeoutMs: this.defaultTimeoutMs,
    });

    // Re-validate final URL after any client/server redirects
    this.validateUrl(navResult.url);

    this.cachedUrl = navResult.url;
    this.cachedSnapshot.clear();

    const frame = await this.emitFrame(ctx);

    return {
      ok: true,
      output: {
        url: navResult.url,
        title: navResult.title,
      },
      untrustedContent: true,
      sourceUrl: navResult.url,
      screenshotBase64: frame?.screenshotBase64,
      durationMs: Date.now() - startMs,
    };
  }

  private async executeSnapshot(
    rawArgs: Record<string, unknown>,
    ctx: ToolExecutionContext,
    startMs: number,
  ): Promise<ToolExecutionResult> {
    const parsed = SnapshotArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: `Invalid browser_snapshot arguments: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        durationMs: Date.now() - startMs,
      };
    }

    const snap = await this.backend.snapshot({ maxElements: parsed.data.maxElements });
    this.cachedUrl = snap.url;
    this.cachedSnapshot.clear();
    for (const el of snap.elements) {
      this.cachedSnapshot.set(el.index, el);
    }

    const snapshotText = formatSnapshotText(snap.elements);
    const frame = await this.emitFrame(ctx);

    return {
      ok: true,
      output: {
        url: snap.url,
        title: snap.title,
        elementCount: snap.elements.length,
        elements: snap.elements,
        snapshotText,
      },
      untrustedContent: true,
      sourceUrl: snap.url,
      screenshotBase64: frame?.screenshotBase64,
      durationMs: Date.now() - startMs,
    };
  }

  private async executeClick(
    rawArgs: Record<string, unknown>,
    ctx: ToolExecutionContext,
    startMs: number,
  ): Promise<ToolExecutionResult> {
    const parsed = ClickArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: `Invalid browser_click arguments: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        durationMs: Date.now() - startMs,
      };
    }

    const { index } = parsed.data;
    const cachedEl = this.cachedSnapshot.get(index);
    if (cachedEl?.href && /^https?:\/\//i.test(cachedEl.href)) {
      this.validateUrl(cachedEl.href);
    }

    const clickResult = await this.backend.click(index);
    if (clickResult.url && clickResult.url !== "about:blank") {
      this.validateUrl(clickResult.url);
    }

    const urlChanged = clickResult.url !== this.cachedUrl;
    this.cachedUrl = clickResult.url;
    if (urlChanged) {
      this.cachedSnapshot.clear();
    }

    const frame = await this.emitFrame(ctx, urlChanged ? undefined : index);

    return {
      ok: true,
      output: {
        clickedIndex: index,
        clickedElement: clickResult.element ?? cachedEl ?? null,
        url: clickResult.url,
        title: clickResult.title,
        navigated: urlChanged,
      },
      untrustedContent: true,
      sourceUrl: clickResult.url,
      screenshotBase64: frame?.screenshotBase64,
      durationMs: Date.now() - startMs,
    };
  }

  private async executeType(
    rawArgs: Record<string, unknown>,
    ctx: ToolExecutionContext,
    startMs: number,
  ): Promise<ToolExecutionResult> {
    const parsed = TypeArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: `Invalid browser_type arguments: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        durationMs: Date.now() - startMs,
      };
    }

    const { index, text, clearFirst, pressEnter } = parsed.data;
    const typeResult = await this.backend.type(index, text, { clearFirst, pressEnter });
    if (typeResult.url && typeResult.url !== "about:blank") {
      this.validateUrl(typeResult.url);
    }

    const urlChanged = typeResult.url !== this.cachedUrl;
    this.cachedUrl = typeResult.url;
    if (urlChanged) {
      this.cachedSnapshot.clear();
    }

    const targetElement = typeResult.element ?? this.cachedSnapshot.get(index);
    const frame = await this.emitFrame(ctx, urlChanged ? undefined : index);

    return {
      ok: true,
      output: {
        index,
        element: targetElement ?? null,
        typedLength: text.length,
        masked: isPasswordField(targetElement),
        url: typeResult.url,
        title: typeResult.title,
      },
      untrustedContent: true,
      sourceUrl: typeResult.url,
      screenshotBase64: frame?.screenshotBase64,
      durationMs: Date.now() - startMs,
    };
  }

  private async executeSubmit(
    rawArgs: Record<string, unknown>,
    ctx: ToolExecutionContext,
    startMs: number,
  ): Promise<ToolExecutionResult> {
    const parsed = SubmitArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: `Invalid browser_submit arguments: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        durationMs: Date.now() - startMs,
      };
    }

    const { index } = parsed.data;
    const submitResult = await this.backend.submit(index);
    if (submitResult.url && submitResult.url !== "about:blank") {
      this.validateUrl(submitResult.url);
    }

    const urlChanged = submitResult.url !== this.cachedUrl;
    this.cachedUrl = submitResult.url;
    if (urlChanged) {
      this.cachedSnapshot.clear();
    }

    const frame = await this.emitFrame(ctx, urlChanged ? undefined : index);

    return {
      ok: true,
      output: {
        submittedIndex: index ?? null,
        submittedElement: submitResult.element ?? null,
        url: submitResult.url,
        title: submitResult.title,
        navigated: urlChanged,
      },
      untrustedContent: true,
      sourceUrl: submitResult.url,
      screenshotBase64: frame?.screenshotBase64,
      durationMs: Date.now() - startMs,
    };
  }

  private async executeExtractText(
    rawArgs: Record<string, unknown>,
    ctx: ToolExecutionContext,
    startMs: number,
  ): Promise<ToolExecutionResult> {
    const parsed = ExtractTextArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: `Invalid browser_extract_text arguments: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        durationMs: Date.now() - startMs,
      };
    }

    const extracted = await this.backend.extractText({ maxChars: parsed.data.maxChars });
    this.cachedUrl = extracted.url;
    const frame = await this.emitFrame(ctx);

    return {
      ok: true,
      output: {
        url: extracted.url,
        title: extracted.title,
        text: extracted.text,
        truncated: extracted.truncated,
      },
      untrustedContent: true,
      sourceUrl: extracted.url,
      screenshotBase64: frame?.screenshotBase64,
      durationMs: Date.now() - startMs,
    };
  }
}

export function createBrowserDriver(config?: BrowserDriverConfig): BrowserDriver {
  return new BrowserDriver(config);
}
