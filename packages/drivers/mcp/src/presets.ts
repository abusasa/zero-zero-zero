import type { MCPPreset } from "./types.js";

export const MCP_PRESETS: MCPPreset[] = [
  {
    id: "github",
    name: "GitHub",
    description:
      "Search repositories, read files, manage issues and pull requests via the official GitHub MCP server.",
    category: "Developer",
    docsUrl: "https://github.com/modelcontextprotocol/servers/tree/main/src/github",
    requiredEnvVars: ["GITHUB_PERSONAL_ACCESS_TOKEN"],
    config: {
      id: "github",
      name: "GitHub",
      transport: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      env: {
        GITHUB_PERSONAL_ACCESS_TOKEN: "",
      },
      enabled: false,
    },
  },
  {
    id: "filesystem",
    name: "Filesystem",
    description:
      "Read, search, and manage files inside explicitly allowed local directories.",
    category: "Local",
    docsUrl: "https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem",
    requiredEnvVars: [],
    config: {
      id: "filesystem",
      name: "Filesystem",
      transport: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/allowed/dir"],
      env: {},
      enabled: false,
    },
  },
  {
    id: "notion",
    name: "Notion",
    description:
      "Search workspace pages, query databases, and create or update Notion docs.",
    category: "Knowledge",
    docsUrl: "https://github.com/makenotion/notion-mcp-server",
    requiredEnvVars: ["NOTION_TOKEN"],
    config: {
      id: "notion",
      name: "Notion",
      transport: "stdio",
      command: "npx",
      args: ["-y", "@notionhq/notion-mcp-server"],
      env: {
        NOTION_TOKEN: "",
      },
      enabled: false,
    },
  },
  {
    id: "google-calendar",
    name: "Google Calendar",
    description:
      "List calendars, check free/busy slots, and create or update calendar events.",
    category: "Productivity",
    docsUrl: "https://github.com/nspady/google-calendar-mcp",
    requiredEnvVars: ["GOOGLE_OAUTH_CREDENTIALS"],
    config: {
      id: "google-calendar",
      name: "Google Calendar",
      transport: "stdio",
      command: "npx",
      args: ["-y", "@cocal/google-calendar-mcp"],
      env: {
        GOOGLE_OAUTH_CREDENTIALS: "",
      },
      enabled: false,
    },
  },
  {
    id: "gmail",
    name: "Gmail",
    description:
      "Search inbox threads, read emails, create drafts, and send messages through Gmail.",
    category: "Communication",
    docsUrl: "https://github.com/GongRzhe/Gmail-MCP-Server",
    requiredEnvVars: ["GMAIL_OAUTH_PATH"],
    config: {
      id: "gmail",
      name: "Gmail",
      transport: "stdio",
      command: "npx",
      args: ["-y", "@gongrzhe/server-gmail-autoauth-mcp"],
      env: {
        GMAIL_OAUTH_PATH: "",
      },
      enabled: false,
    },
  },
  {
    id: "linear",
    name: "Linear",
    description:
      "Inspect projects, search issues, and create or update Linear tickets via Linear's MCP endpoint.",
    category: "Project Management",
    docsUrl: "https://linear.app/docs/mcp",
    requiredEnvVars: [],
    config: {
      id: "linear",
      name: "Linear",
      transport: "sse",
      url: "https://mcp.linear.app/sse",
      enabled: false,
    },
  },
];

export function getMcpPresetById(id: string): MCPPreset | undefined {
  return MCP_PRESETS.find((preset) => preset.id === id);
}
