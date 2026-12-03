#!/usr/bin/env node
// PostOnce MCP server for stdio clients (Claude Code, Claude Desktop, Cursor, Codex, Windsurf, VS Code).
// It connects to the hosted PostOnce MCP server with your API key and serves the same tools over stdio,
// so the tools always match https://postonce.to/mcp.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { createRequire } from "node:module";

const { version } = createRequire(import.meta.url)("./package.json");
const KEY_URL = "https://postonce.to/dashboard/preferences";

function option(name) {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === `--${name}`) return args[i + 1];
    if (args[i].startsWith(`--${name}=`)) return args[i].slice(name.length + 3);
  }
  return undefined;
}

const apiKey = (option("api-key") || process.env.POSTONCE_API_KEY || "").trim().replace(/^Bearer\s+/i, "");
const url = option("url") || process.env.POSTONCE_MCP_URL || "https://postonce.to/mcp";

if (process.argv.includes("--version")) {
  console.log(version);
  process.exit(0);
}

if (!apiKey) {
  console.error(
    `PostOnce MCP: set POSTONCE_API_KEY to a PostOnce API key (create one at ${KEY_URL} → API keys).\n` +
      "Prefer no key? Add https://postonce.to/mcp as a remote MCP server and sign in with OAuth instead.",
  );
  process.exit(1);
}

const remote = new Client({ name: "postonce-mcp-npm", version });
try {
  await remote.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${apiKey}`, "User-Agent": `postonce-mcp-npm/${version}` } },
    }),
  );
} catch (error) {
  const unauthorized = /401|unauthori[sz]ed|invalid_token/i.test(String(error?.message ?? error));
  console.error(
    unauthorized
      ? `PostOnce MCP: the API key was refused. Create a new one at ${KEY_URL} → API keys.`
      : `PostOnce MCP: could not reach ${url}: ${error?.message ?? error}`,
  );
  process.exit(1);
}

const caps = remote.getServerCapabilities() ?? {};
const remoteInfo = remote.getServerVersion();
const server = new Server(
  { name: "postonce", title: "PostOnce", version },
  {
    capabilities: {
      tools: {},
      ...(caps.prompts ? { prompts: {} } : {}),
      ...(caps.resources ? { resources: {} } : {}),
    },
    instructions: remote.getInstructions(),
  },
);

server.setRequestHandler(ListToolsRequestSchema, (req) => remote.listTools(req.params));
server.setRequestHandler(CallToolRequestSchema, (req) => remote.callTool(req.params));
if (caps.prompts) {
  server.setRequestHandler(ListPromptsRequestSchema, (req) => remote.listPrompts(req.params));
  server.setRequestHandler(GetPromptRequestSchema, (req) => remote.getPrompt(req.params));
}
if (caps.resources) {
  server.setRequestHandler(ListResourcesRequestSchema, (req) => remote.listResources(req.params));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, (req) => remote.listResourceTemplates(req.params));
  server.setRequestHandler(ReadResourceRequestSchema, (req) => remote.readResource(req.params));
}

const close = async () => {
  await Promise.allSettled([server.close(), remote.close()]);
  process.exit(0);
};
process.on("SIGINT", close);
process.on("SIGTERM", close);
server.onclose = () => remote.close();

await server.connect(new StdioServerTransport());
console.error(`PostOnce MCP ${version} ready (${remoteInfo?.name ?? "postonce"} at ${url})`);
