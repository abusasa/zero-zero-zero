import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
  MCPServerConfigSchema,
  type ToolCallRequest,
  type ToolExecutionContext,
} from "@zzz/shared";
import {
  MCPHubDriver,
  MCP_PRESETS,
  createMCPHubDriver,
  getMcpPresetById,
  validateMcpEndpointUrl,
} from "../index.js";

const MOCK_SERVER_SCRIPT = fileURLToPath(new URL("./mock-mcp-server.js", import.meta.url));

const TEST_CTX: ToolExecutionContext = {
  sessionId: "sess-mcp-1",
  taskId: "task-mcp-1",
  stepIndex: 1,
};

function makeCall(toolName: string, args: Record<string, unknown>): ToolCallRequest {
  return {
    id: `call-${toolName}`,
    toolName,
    driver: "mcp",
    args,
  };
}

describe("MCP_PRESETS", () => {
  it("exports valid presets for GitHub, Filesystem, Notion, Google Calendar, Gmail, and Linear", () => {
    const ids = MCP_PRESETS.map((p) => p.id);
    assert.deepEqual(ids, [
      "github",
      "filesystem",
      "notion",
      "google-calendar",
      "gmail",
      "linear",
    ]);

    for (const preset of MCP_PRESETS) {
      const parsed = MCPServerConfigSchema.parse(preset.config);
      assert.equal(parsed.id, preset.id);
      assert.equal(getMcpPresetById(preset.id)?.name, preset.name);
      assert.ok(preset.description.length > 10);
      assert.ok(preset.docsUrl.startsWith("https://"));
    }
  });
});

describe("MCPHubDriver stdio integration", () => {
  it("completes initialize handshake, lists namespaced tools with risk inference, executes tools/call, previews, and disposes cleanly", async () => {
    const driver = createMCPHubDriver({
      servers: [
        {
          id: "mock",
          name: "Mock Echo Server",
          transport: "stdio",
          command: process.execPath,
          args: [MOCK_SERVER_SCRIPT],
          env: { MOCK_ENV_TAG: "zzz-test" },
          enabled: true,
        },
      ],
      requestTimeoutMs: 5000,
    });

    try {
      assert.equal(driver.category, "mcp");
      assert.equal(await driver.isAvailable(), true);

      const tools = await driver.listTools();
      assert.equal(tools.length, 4);

      const byName = new Map(tools.map((t) => [t.name, t]));
      const echoTool = byName.get("mcp_mock_echo");
      const searchTool = byName.get("mcp_mock_search_docs");
      const deleteTool = byName.get("mcp_mock_delete_item");
      const createTool = byName.get("mcp_mock_create_issue");

      assert.ok(echoTool);
      assert.equal(echoTool.driver, "mcp");
      assert.equal(echoTool.defaultRisk, "LOW");
      assert.equal(echoTool.mutating, false);
      assert.equal(echoTool.supportsPreview, true);

      assert.ok(searchTool);
      assert.equal(searchTool.defaultRisk, "LOW");
      assert.equal(searchTool.mutating, false);

      assert.ok(deleteTool);
      assert.equal(deleteTool.defaultRisk, "HIGH");
      assert.equal(deleteTool.mutating, true);

      assert.ok(createTool);
      assert.equal(createTool.defaultRisk, "HIGH");
      assert.equal(createTool.mutating, true);

      const preview = await driver.preview(
        makeCall("mcp_mock_delete_item", { id: "item-42" }),
      );
      assert.ok(preview);
      assert.equal(preview.details.serverId, "mock");
      assert.equal(preview.details.toolName, "delete_item");
      assert.ok(preview.details.arguments?.includes("item-42"));

      const echoRes = await driver.execute(
        makeCall("mcp_mock_echo", { message: "hello-world" }),
        TEST_CTX,
      );
      assert.equal(echoRes.ok, true);
      assert.equal(echoRes.untrustedContent, true);
      const output = echoRes.output as { text: string; serverId: string; toolName: string };
      assert.equal(output.serverId, "mock");
      assert.equal(output.toolName, "echo");
      assert.equal(output.text, "echo:hello-world|initialized:true|env:zzz-test");

      const statuses = driver.getServerStatuses();
      assert.equal(statuses.length, 1);
      assert.equal(statuses[0]?.connected, true);
      assert.equal(statuses[0]?.toolCount, 4);
    } finally {
      await driver.dispose();
    }

    assert.equal(driver.getServerStatuses().length, 0);
  });

  it("applies defaultRiskOverride from MCPServerConfig and returns false availability when no servers enabled", async () => {
    const emptyDriver = new MCPHubDriver({ servers: [] });
    assert.equal(await emptyDriver.isAvailable(), false);

    const overrideDriver = new MCPHubDriver({
      servers: [
        {
          id: "locked",
          name: "Locked Server",
          transport: "stdio",
          command: process.execPath,
          args: [MOCK_SERVER_SCRIPT],
          enabled: true,
          defaultRiskOverride: "HIGH",
        },
      ],
      requestTimeoutMs: 5000,
    });

    try {
      const tools = await overrideDriver.listTools();
      const echoTool = tools.find((t) => t.name === "mcp_locked_echo");
      assert.ok(echoTool);
      assert.equal(echoTool.defaultRisk, "HIGH");
      assert.equal(echoTool.mutating, true);
    } finally {
      await overrideDriver.dispose();
    }
  });
});

describe("MCPHubDriver HTTP/SSE transport & SSRF awareness", () => {
  it("supports HTTP JSON and SSE text/event-stream responses with Mcp-Session-Id propagation", async () => {
    const seenSessionHeaders: Array<string | null> = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      const headers = new Headers(init?.headers);
      seenSessionHeaders.push(headers.get("mcp-session-id"));
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        id?: number;
        method: string;
        params?: Record<string, unknown>;
      };

      if (body.method === "initialize") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              protocolVersion: "2024-11-05",
              capabilities: { tools: {} },
              serverInfo: { name: "remote-http-mcp", version: "1.0.0" },
            },
          }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "Mcp-Session-Id": "sess-abc-123",
            },
          },
        );
      }

      if (body.method === "notifications/initialized") {
        return new Response("", { status: 202 });
      }

      if (body.method === "tools/list") {
        const ssePayload = [
          "event: message",
          `data: ${JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              tools: [
                {
                  name: "post_comment",
                  description: "Posts a comment",
                  inputSchema: { type: "object", properties: { body: { type: "string" } } },
                },
              ],
            },
          })}`,
          "",
          "",
        ].join("\n");
        return new Response(ssePayload, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      }

      if (body.method === "tools/call") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              content: [{ type: "text", text: "comment-created" }],
              isError: false,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response("Not Found", { status: 404 });
    };

    const driver = new MCPHubDriver({
      servers: [
        {
          id: "localhttp",
          name: "Local HTTP MCP",
          transport: "http",
          url: "http://localhost:3100/mcp",
          enabled: true,
        },
      ],
      fetchImpl: mockFetch,
    });

    try {
      const tools = await driver.listTools();
      assert.equal(tools.length, 1);
      assert.equal(tools[0]?.name, "mcp_localhttp_post_comment");
      assert.equal(tools[0]?.defaultRisk, "HIGH");
      assert.equal(tools[0]?.mutating, true);

      const res = await driver.execute(
        makeCall("mcp_localhttp_post_comment", { body: "Ship it" }),
        TEST_CTX,
      );
      assert.equal(res.ok, true);
      assert.equal(res.untrustedContent, true);
      assert.equal(res.sourceUrl, "http://localhost:3100/mcp");
      assert.equal((res.output as { text: string }).text, "comment-created");
      assert.equal(seenSessionHeaders[0], null);
      assert.equal(seenSessionHeaders[1], "sess-abc-123");
      assert.equal(seenSessionHeaders[2], "sess-abc-123");
    } finally {
      await driver.dispose();
    }
  });

  it("allows configured local MCP URLs while blocking metadata hosts and untrusted private URLs", () => {
    // Explicitly configured user local endpoint allowed
    const localUrl = validateMcpEndpointUrl("http://localhost:3001/mcp", {
      allowConfiguredPrivate: true,
    });
    assert.equal(localUrl.hostname, "localhost");

    // Cloud metadata always blocked even for configured endpoints
    assert.throws(() =>
      validateMcpEndpointUrl("http://169.254.169.254/latest/meta-data/", {
        allowConfiguredPrivate: true,
      }),
    );
    assert.throws(() =>
      validateMcpEndpointUrl("http://metadata.google.internal/mcp", {
        allowConfiguredPrivate: true,
      }),
    );

    // Untrusted URL mode blocks private/loopback via assertSafePublicUrl
    assert.throws(() =>
      validateMcpEndpointUrl("http://localhost:3001/mcp", {
        allowConfiguredPrivate: false,
      }),
    );
    assert.throws(() =>
      validateMcpEndpointUrl("http://10.0.0.1/mcp", {
        allowConfiguredPrivate: false,
      }),
    );
  });
});
