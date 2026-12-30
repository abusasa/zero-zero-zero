import readline from "node:readline";

interface IncomingRpc {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
}

let initializedNotified = false;

function send(message: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let msg: IncomingRpc;
  try {
    msg = JSON.parse(trimmed) as IncomingRpc;
  } catch {
    return;
  }

  if (msg.method === "notifications/initialized") {
    initializedNotified = true;
    return;
  }

  if (msg.id === undefined) {
    return;
  }

  switch (msg.method) {
    case "initialize":
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: {
            name: "mock-echo-mcp",
            version: "1.0.0",
          },
        },
      });
      break;

    case "tools/list":
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          tools: [
            {
              name: "echo",
              description: "Echoes a message back with handshake status",
              inputSchema: {
                type: "object",
                properties: {
                  message: { type: "string" },
                },
                required: ["message"],
              },
            },
            {
              name: "search_docs",
              description: "Search internal mock documentation",
              inputSchema: {
                type: "object",
                properties: {
                  query: { type: "string" },
                },
                required: ["query"],
              },
            },
            {
              name: "delete_item",
              description: "Delete an item by id",
              inputSchema: {
                type: "object",
                properties: {
                  id: { type: "string" },
                },
                required: ["id"],
              },
            },
            {
              name: "create_issue",
              description: "Create a new issue",
              inputSchema: {
                type: "object",
                properties: {
                  title: { type: "string" },
                },
                required: ["title"],
              },
            },
          ],
        },
      });
      break;

    case "tools/call": {
      const toolName = String(msg.params?.name ?? "");
      const toolArgs = (msg.params?.arguments ?? {}) as Record<string, unknown>;

      if (toolName === "echo") {
        const message = String(toolArgs.message ?? "");
        const envTag = process.env.MOCK_ENV_TAG ?? "none";
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [
              {
                type: "text",
                text: `echo:${message}|initialized:${String(initializedNotified)}|env:${envTag}`,
              },
            ],
            isError: false,
          },
        });
      } else if (toolName === "delete_item") {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [
              {
                type: "text",
                text: `deleted:${String(toolArgs.id ?? "")}`,
              },
            ],
            isError: false,
          },
        });
      } else {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [
              {
                type: "text",
                text: `Unknown mock tool: ${toolName}`,
              },
            ],
            isError: true,
          },
        });
      }
      break;
    }

    default:
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: {
          code: -32601,
          message: `Method not found: ${String(msg.method)}`,
        },
      });
  }
});

rl.on("close", () => {
  process.exit(0);
});

process.on("SIGTERM", () => {
  process.exit(0);
});
