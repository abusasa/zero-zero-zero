# Contributing to ZeroZeroZero (ZZZ)

Thank you for contributing to ZeroZeroZero. This guide covers the repository structure, driver contracts, testing setup, and pull request checklist.

## Prerequisites

- Node.js `>= 22.5.0` (uses built-in `node:sqlite` and `node:test`, with no native SQLite compilation step)
- npm 10+ (ships with Node.js 22)
- Optional: Docker + Docker Compose v2 for full-stack container testing with SearXNG

## Monorepo Layout

ZeroZeroZero uses npm workspaces defined in the root `package.json`:

```text
zero-zero-zero/
├── apps/
│   └── web/                    # @zzz/web - Next.js App Router + PWA interface and API routes
├── packages/
│   ├── shared/                 # @zzz/shared - Zod schemas, ToolDriver contract, SSRF and sanitization helpers
│   ├── db/                     # @zzz/db - SQLite persistence (node:sqlite) and AES-256-GCM secret storage
│   ├── core/                   # @zzz/core - LLM registry, deterministic Policy Engine, Guardian AI, Orchestrator
│   └── drivers/
│       ├── search/             # @zzz/driver-search - SearXNG, DuckDuckGo fallback, Tavily, safe page fetcher
│       ├── browser/            # @zzz/driver-browser - Playwright automation with numbered DOM snapshots
│       ├── messaging/          # @zzz/driver-messaging - Telegram Bot API, webhooks, SMTP email
│       └── mcp/                # @zzz/driver-mcp - MCP JSON-RPC 2.0 client (stdio, SSE/HTTP) and presets
├── docker/
│   ├── Dockerfile              # Multi-stage Node 22-slim image
│   └── searxng/settings.yml    # Self-hosted SearXNG config with JSON output enabled
├── docker-compose.yml          # App + internal SearXNG stack
└── .github/workflows/ci.yml    # CI workflow (build, typecheck, test on Node 22)
```

## Implementing a `ToolDriver`

Every execution integration in ZeroZeroZero implements the `ToolDriver` interface from `@zzz/shared` (`packages/shared/src/tools.ts`):

```ts
export interface ToolDriver {
  readonly id: string;
  readonly category: DriverCategory; // "search" | "browser" | "messaging" | "mcp"
  readonly displayName: string;
  isAvailable(): Promise<boolean>;
  listTools(): Promise<ToolDefinition[]>;
  preview?(call: ToolCallRequest): Promise<ToolPreview | null>;
  execute(
    call: ToolCallRequest,
    ctx: ToolExecutionContext,
  ): Promise<ToolExecutionResult>;
  dispose?(): Promise<void>;
}
```

When adding a new tool or driver:

1. **Declare accurate metadata in `ToolDefinition`:** set `defaultRisk` (`"LOW" | "MEDIUM" | "HIGH"`), `mutating` (`true` for any write/send/submit/delete action), `supportsPreview`, and a clear `inputSchema`.
2. **Implement `preview(call)` for mutating tools:** return a human-readable `ToolPreview` (`summary`, `details`, and optional `targetUrl` or `screenshotBase64`) so users can inspect or edit arguments before approving.
3. **Protect against SSRF:** validate every outbound user-supplied or model-supplied URL with `assertSafePublicUrl(url, { allowDomains, blockDomains })` from `@zzz/shared`.
4. **Mark external content as untrusted:** set `untrustedContent: true` and `sourceUrl` on `ToolExecutionResult` whenever output comes from web pages, search results, or third-party systems so the orchestrator wraps it via `wrapUntrustedData()`.
5. **Respect cancellation and timeouts:** pass `ctx.signal` through to `fetch` or long-running calls and clean up resources in `dispose()`.
6. **Support deterministic testing:** inject HTTP/transport/browser backends via constructor options so tests run offline without external API keys.

## Running Builds, Typechecks, and Tests

ZeroZeroZero uses the built-in Node.js test runner (`node:test`) and `node:assert/strict`. Each TypeScript package compiles to `dist/` with `tsc` and runs `node --test dist/__tests__/*.test.js`.

Run everything across all workspaces:

```bash
npm run build
npm run typecheck
npm run test
```

Run checks for a single workspace:

```bash
npm run build --workspace=@zzz/core
npm run typecheck --workspace=@zzz/core
npm run test --workspace=@zzz/core
```

Run a single compiled test file directly:

```bash
node --test packages/shared/dist/__tests__/security.test.js
```

## Coding Standards

- TypeScript strict mode (`strict: true`, `noUncheckedIndexedAccess: true` in `tsconfig.base.json`).
- Validate external inputs, API payloads, and LLM JSON outputs with Zod schemas.
- Never commit `.env`, API keys, tokens, or SQLite `.db` files. Never log secret values.
- Keep UI components clean, high-contrast, and functional without decorative bloat.
- Use standard ASCII hyphens (`-`) in documentation, comments, and UI strings (avoid em-dash and en-dash characters).

## Pull Request Checklist

Before opening a PR against `main`, confirm:

- [ ] `npm run build` passes with zero errors.
- [ ] `npm run typecheck` passes across all workspaces.
- [ ] `npm run test` passes, with new unit or integration tests covering your changes.
- [ ] Any new outbound URL handling uses `assertSafePublicUrl`.
- [ ] Any new mutating or external-side-effect tool defaults to `HIGH` risk (or appropriate policy rule) and provides `preview()`.
- [ ] No secrets, credentials, or `.env` files are included in the diff.
- [ ] `README.md` or `.env.example` is updated if you added or renamed environment variables.
