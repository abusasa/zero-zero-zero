# ZeroZeroZero (ZZZ)

Self-hosted AI internet interface built on a dual-loop **Worker + Guardian** architecture.

ZeroZeroZero separates *doing* from *verifying*: one model plans and executes steps across the web, while an independent Guardian layer and deterministic Policy Engine audit every action for prompt injection, SSRF, and unauthorized side effects before anything leaves your machine.

## The 3-Zero Concept

| Zero | Layer | Role |
|---|---|---|
| **1st Zero** | **Input** | Natural intent via text or voice (instant browser Web Speech API dictation or Whisper-compatible `/api/stt`). |
| **2nd Zero** | **Reasoning + Safety** | Dual-loop orchestration: a Worker AI plans tool calls, a deterministic Policy Engine + Guardian AI audits each call, and Human-in-the-Loop approvals gate mutating actions. |
| **3rd Zero** | **Execution** | Modular `ToolDriver` runtime spanning Search, Browser automation, Messaging, and MCP servers. |

## Architecture

```mermaid
flowchart TD
    U["1st Zero: User Input (Text / Voice STT)"] --> WEB["Next.js PWA + SSE Stream (@zzz/web)"]
    WEB --> ORCH["2nd Zero: Orchestrator (@zzz/core)"]
    ORCH --> WORKER["Worker AI (Plans Steps & Tool Calls)"]
    WORKER --> POLICY["Deterministic Policy Engine (SSRF, Domains, Loop & Risk Rules)"]
    POLICY --> GUARD["Guardian AI Critic (Prompt Injection & Safety Audit)"]
    GUARD -->|"ALLOW (LOW / MEDIUM)"| EXEC["3rd Zero: ToolDriver Router"]
    GUARD -->|"REQUIRE_APPROVAL (HIGH)"| HITL["Human-in-the-Loop Approval Card (Approve / Edit / Reject)"]
    GUARD -->|"BLOCK / REVISE"| WORKER
    HITL -->|"Approved / Edited"| EXEC
    HITL -->|"Rejected"| WORKER
    EXEC --> D1["@zzz/driver-search (SearXNG / DDG / Tavily)"]
    EXEC --> D2["@zzz/driver-browser (Playwright + Live Frames)"]
    EXEC --> D3["@zzz/driver-messaging (Telegram / Webhook / SMTP)"]
    EXEC --> D4["@zzz/driver-mcp (stdio / HTTP / SSE MCP Hub)"]
    D1 & D2 & D3 & D4 -->|"wrapUntrustedData()"| ORCH
    ORCH --> DB["SQLite + AES-256-GCM Secrets (@zzz/db)"]
```

## Key Features

| Area | Capabilities |
|---|---|
| **Guardian AI + Prompt Injection Defense** | Hard code-level Policy Engine combined with an optional Guardian LLM critic. Strips hidden DOM nodes (`display:none`, `opacity:0`, `aria-hidden`), wraps external output in `<untrusted_data>` delimiters, blocks SSRF/private IPs, and detects repetitive tool loops. |
| **Human-in-the-Loop Approvals** | Mutating actions (`send_email`, `send_telegram`, `send_webhook`, `browser_submit`, deletes, payments, logins, mutating MCP tools) pause execution and render an inline preview card where you can approve, edit arguments, or reject. |
| **4 Modular Drivers** | Built-in Search (`SearXNG` + DuckDuckGo fallback + Tavily), Browser (numbered interactive DOM snapshots + live JPEG viewport), Messaging (Telegram, Webhook, SMTP), and MCP Hub (`stdio` and HTTP/SSE with GitHub, Filesystem, Notion, Google Calendar, Gmail, and Linear presets). |
| **Voice STT** | Built-in microphone button supporting zero-config Web Speech API dictation in the browser plus server-side `/api/stt` forwarding to OpenAI Whisper or any Whisper-compatible endpoint. |
| **Local-First SQLite + AES-256-GCM** | Zero external database setup via Node 22 built-in `node:sqlite`. Sessions, step timelines, and Guardian audit logs persist in `./data/zzz.db`; API keys configured in `/settings` are encrypted at rest with scrypt + AES-256-GCM using `APP_SECRET`. |
| **Multi-Provider LLM (incl. Ollama)** | Independent provider and model selection for Worker AI and Guardian AI across Gemini, OpenAI, Anthropic, OpenRouter, and local Ollama (`OLLAMA_BASE_URL`). |

## Quickstart

### Option 1: Docker Compose (App + Self-Hosted SearXNG)

Runs ZeroZeroZero on port `3000` with a private SearXNG instance on an internal Docker network and persistent SQLite storage in `./data`.

```bash
cp .env.example .env
docker compose up -d --build
```

Open `http://localhost:3000` and configure at least one LLM provider key in `.env` or under `/settings`.

### Option 2: Local Node.js Development

Requires Node.js `>= 22.5.0`.

```bash
cp .env.example .env && npm install && npm run build
npm run dev
```

Open `http://localhost:3000`. If SearXNG is not running locally, the Search driver automatically falls back to DuckDuckGo (or Tavily if `TAVILY_API_KEY` is set).

## Environment Variables

All configuration options are documented in `.env.example`. API keys can be supplied via `.env` or stored encrypted in SQLite via the `/settings` UI.

| Variable | Default | Description |
|---|---|---|
| `APP_SECRET` | dev fallback | 32+ char secret used to derive AES-256-GCM keys for stored secrets in SQLite. |
| `DATABASE_PATH` | `./data/zzz.db` | Path to the SQLite database file (`/app/data/zzz.db` inside Docker). |
| `GEMINI_API_KEY` | empty | Google Gemini API key. |
| `OPENAI_API_KEY` | empty | OpenAI API key. |
| `ANTHROPIC_API_KEY` | empty | Anthropic API key. |
| `OPENROUTER_API_KEY` | empty | OpenRouter API key. |
| `OLLAMA_BASE_URL` | `http://localhost:11434/v1` | OpenAI-compatible Ollama endpoint for local models. |
| `WORKER_PROVIDER` / `WORKER_MODEL` | `gemini` / `gemini-2.5-flash` | Default provider and model for the Worker AI. |
| `GUARDIAN_PROVIDER` / `GUARDIAN_MODEL` | `gemini` / `gemini-2.5-flash` | Default provider and model for the Guardian AI. |
| `GUARDIAN_MODE` | `balanced` | Policy strictness: `strict`, `balanced`, or `autonomous`. |
| `SEARXNG_URL` | `http://localhost:8080` | SearXNG base URL (`http://searxng:8080` in Docker Compose). |
| `TAVILY_API_KEY` | empty | Optional Tavily Search API key. |
| `STT_PROVIDER` / `STT_API_KEY` | `openai` / empty | Speech-to-text provider and key for `/api/stt`. |
| `STT_BASE_URL` / `STT_MODEL` | `https://api.openai.com/v1` / `whisper-1` | Whisper-compatible endpoint URL and model name. |
| `SMTP_HOST` / `SMTP_PORT` | empty / `587` | Outbound SMTP server host and port for `send_email`. |
| `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | empty | SMTP authentication credentials and sender address. |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_DEFAULT_CHAT_ID` | empty | Telegram Bot token and default target chat ID for `send_telegram`. |
| `PLAYWRIGHT_HEADLESS` | `true` | Run Playwright browser sessions headless (`true`) or headed (`false`). |
| `MAX_STEPS_PER_TASK` | `15` | Hard ceiling on Worker tool steps per task (1 to 50). |

## Extending with Custom Drivers

ZeroZeroZero is built around a small `ToolDriver` contract in `packages/shared/src/tools.ts`:

```ts
import type {
  ToolCallRequest,
  ToolDefinition,
  ToolDriver,
  ToolExecutionContext,
  ToolExecutionResult,
  ToolPreview,
} from "@zzz/shared";

export class CustomDriver implements ToolDriver {
  readonly id = "custom";
  readonly category = "mcp";
  readonly displayName = "Custom Driver";

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async listTools(): Promise<ToolDefinition[]> {
    return [
      {
        name: "custom_lookup",
        driver: "mcp",
        description: "Fetch a read-only record by ID.",
        defaultRisk: "LOW",
        mutating: false,
        supportsPreview: false,
        inputSchema: {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"],
        },
      },
    ];
  }

  async preview(call: ToolCallRequest): Promise<ToolPreview | null> {
    return { summary: `Run ${call.toolName}`, details: { id: String(call.args.id ?? "") } };
  }

  async execute(
    call: ToolCallRequest,
    _ctx: ToolExecutionContext,
  ): Promise<ToolExecutionResult> {
    const start = Date.now();
    return {
      ok: true,
      output: { id: call.args.id },
      untrustedContent: false,
      durationMs: Date.now() - start,
    };
  }
}
```

For quick third-party integrations without writing TypeScript, connect any Model Context Protocol server from `/settings` (supports both local `stdio` commands and remote `http`/`sse` endpoints). Tools are automatically namespaced as `mcp_<serverId>_<toolName>` and risk-classified before execution.

See [CONTRIBUTING.md](./CONTRIBUTING.md) for full monorepo architecture and testing instructions.

## Security Model

ZeroZeroZero assumes every web page, search snippet, and third-party API response can contain hostile prompt-injection instructions:

1. **Deterministic Policy Engine (cannot be bypassed by the LLM):**
   - **SSRF protection:** `assertSafePublicUrl()` blocks `localhost`, private IPv4/IPv6 ranges (`10.0.0.0/8`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, `::1`, `fc00::/7`, `fe80::/10`), `.local`/`.internal` hosts, and non-HTTP(S) schemes.
   - **Domain allow/block lists:** configurable in `/settings` and enforced before network requests.
   - **Forced HIGH-risk gating:** outbound messaging, form submissions, payments, deletions, logins, and mutating MCP calls require approval.
   - **Runaway limits:** enforces `MAX_STEPS_PER_TASK` and halts repeated identical tool loops.
2. **Guardian AI Modes:**
   - `strict`: requires user approval for `MEDIUM` and `HIGH` risk actions.
   - `balanced` (default): auto-runs `LOW` and safe `MEDIUM` actions; pauses for approval on `HIGH` risk or suspected prompt injection.
   - `autonomous`: auto-runs `LOW`/`MEDIUM`, while still enforcing hard policy blocks and critical `HIGH`-risk gates.
3. **Untrusted Data Isolation:** fetched page text and search results have hidden HTML nodes removed and are wrapped in escaped `<untrusted_data source="...">` tags before returning to the Worker model.
4. **Encrypted Secrets & Audit Trail:** stored keys are encrypted with scrypt + AES-256-GCM and never returned in raw form by `/api/settings`. Every Guardian verdict and user decision (`auto`, `approve`, `edit`, `reject`, `blocked`) is logged in SQLite and viewable in the Audit Log pane.

## Roadmap

- **v0.2 - Jarvis Voice Mode:** low-latency continuous voice loop with hands-free wake/stop controls and spoken status summaries for approvals.
- **v0.3 - Sign Language & Camera Gesture Input:** optional client-side camera pipeline translating hand gestures and sign language phrases into 1st-Zero intents for accessible hands-free control.
- **v0.4 - Desktop Overlay:** lightweight global hotkey HUD for launching tasks, inspecting live browser frames, and resolving Guardian approvals from any desktop workspace.

## License

MIT. See [LICENSE](./LICENSE).
