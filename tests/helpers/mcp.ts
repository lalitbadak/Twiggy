// The official MCP client, wired straight to the /mcp route handlers. A test file using this
// must mock getDb() itself.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import * as mcpRoute from "@/app/mcp/route";
import { issueToken } from "@/lib/auth/tokens";
import type { Db } from "@/lib/db";
import { createUser } from "./commerce";

export const MCP_URL = "http://localhost/mcp";
export const MODERN = "2026-07-28";
export const LEGACY = "2025-11-25";
/** Named after the request each handshake opens with (P14). */
export const HANDSHAKES = ["initialize", "server/discover"] as const;
export type Handshake = (typeof HANDSHAKES)[number];

export async function mcpUser(db: Db, profile?: Parameters<typeof createUser>[1]) {
  const user = await createUser(db, profile);
  const { token } = await issueToken(db, user.id, "mcp");
  return { user, token };
}

export async function connect(token: string, handshake: Handshake = "server/discover") {
  /** The JSON-RPC methods sent, and the X-Request-Id of each answer. */
  const methods: string[] = [];
  const requestIds: string[] = [];
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: async (url, init) => {
      if (typeof init?.body === "string") methods.push(JSON.parse(init.body).method);
      const request = new Request(url, init);
      const response = await mcpRoute[request.method as keyof typeof mcpRoute](request);
      requestIds.push(response.headers.get("x-request-id") ?? "");
      return response;
    },
  });
  const client = new Client(
    { name: "twiggy-tests", version: "1.0.0" },
    {
      versionNegotiation: { mode: handshake === "initialize" ? "legacy" : { pin: MODERN } },
    },
  );
  await client.connect(transport);
  return { client, methods, requestIds };
}

export async function call(client: Client, name: string, args: object = {}) {
  const result = await client.callTool({ name, arguments: args as Record<string, unknown> });
  const [first] = result.content;
  return {
    isError: result.isError === true,
    text: first?.type === "text" ? first.text : "",
    data: result.structuredContent,
  };
}

/** The data of a call that must succeed. */
export async function data<T = Record<string, unknown>>(
  client: Client,
  name: string,
  args?: object,
): Promise<T> {
  const reply = await call(client, name, args);
  if (reply.isError) throw new Error(`${name}: ${reply.text}`);
  return reply.data as T;
}

/** The { error, code, details? } of a call that must be refused. */
export async function refusal(client: Client, name: string, args?: object) {
  const reply = await call(client, name, args);
  if (!reply.isError) throw new Error(`${name} was not refused`);
  return JSON.parse(reply.text) as {
    error: string;
    code: string;
    details?: Record<string, unknown>;
  };
}
