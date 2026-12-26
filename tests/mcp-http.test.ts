import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as mcpRoute from "@/app/mcp/route";
import { SESSION_COOKIE } from "@/lib/auth/request";
import { hashToken, issueToken, revokeAllTokens, TOKEN_TTL_MS } from "@/lib/auth/tokens";
import type { Db } from "@/lib/db";
import { INSTRUCTIONS } from "@/lib/mcp/server";
import { createTestDb } from "./helpers/test-db";
import { createUser, TIMEOUT } from "./helpers/commerce";
import {
  connect,
  data,
  HANDSHAKES,
  LEGACY,
  MCP_URL,
  mcpUser,
  MODERN,
} from "./helpers/mcp";

const store = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db", () => ({ getDb: () => store.db }));

let db: Db;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  store.db = db;
}, TIMEOUT);

afterAll(async () => {
  vi.unstubAllEnvs();
  await close?.();
});

const initialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: LEGACY, capabilities: {}, clientInfo: { name: "raw", version: "1" } },
};

function send(method: "GET" | "POST" | "DELETE", headers: Record<string, string> = {}) {
  return mcpRoute[method](
    new Request(MCP_URL, {
      method,
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        ...headers,
      },
      body: method === "POST" ? JSON.stringify(initialize) : undefined,
    }),
  );
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const freshToken = async () => (await mcpUser(db)).token;

function expectPrivate(response: Response) {
  expect(response.headers.get("cache-control")).toBe("no-store, no-transform");
  expect(response.headers.get("x-request-id")).toBeTruthy();
}

describe("handshake", () => {
  it.each(HANDSHAKES)("connects with %s", async (handshake) => {
    const { client, methods } = await connect(await freshToken(), handshake);
    expect(methods[0]).toBe(handshake);
    expect(methods).not.toContain(HANDSHAKES.find((other) => other !== handshake));
    expect(client.getNegotiatedProtocolVersion()).toBe(
      handshake === "initialize" ? LEGACY : MODERN,
    );
    expect(client.getServerVersion()).toMatchObject({ name: "twiggy", version: "0.1.0" });
    expect(client.getInstructions()).toBe(INSTRUCTIONS);
    expect((await client.listTools()).tools).toHaveLength(12);
  });

  it("starts no session", async () => {
    const response = await send("POST", bearer(await freshToken()));
    expect(response.status).toBe(200);
    expect(response.headers.get("mcp-session-id")).toBeNull();
    expectPrivate(response);
    expect(await response.text()).toContain('"serverInfo"');
  });

  it("has no stream to open and no session to delete", async () => {
    const token = await freshToken();
    for (const method of ["GET", "DELETE"] as const) {
      const response = await send(method, bearer(token));
      expect(response.status).toBe(405);
      expectPrivate(response);
      expect((await send(method)).status).toBe(401);
    }
  });
});

describe("bearer token", () => {
  const account = () => createUser(db);
  const refused: { sent: string; headers: () => Promise<Record<string, string>> }[] = [
    { sent: "no header", headers: async () => ({}) },
    { sent: "another scheme", headers: async () => ({ authorization: "Basic dXNlcg==" }) },
    { sent: "an unknown token", headers: async () => bearer("twg_unknown") },
    {
      sent: "a web session token",
      headers: async () => bearer((await issueToken(db, (await account()).id, "session")).token),
    },
    {
      sent: "a session cookie",
      headers: async () => {
        const { token } = await issueToken(db, (await account()).id, "session");
        return { cookie: `${SESSION_COOKIE}=${token}` };
      },
    },
    {
      sent: "an expired token",
      headers: async () => {
        const issued = new Date(Date.now() - TOKEN_TTL_MS - 1000);
        return bearer((await issueToken(db, (await account()).id, "mcp", issued)).token);
      },
    },
    {
      sent: "a revoked token",
      headers: async () => {
        const { user, token } = await mcpUser(db);
        await revokeAllTokens(db, user.id, "mcp");
        return bearer(token);
      },
    },
  ];

  it.each(refused)("refuses $sent with 401", async ({ headers }) => {
    const response = await send("POST", await headers());
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toMatch(/^Bearer .*error="invalid_token"/);
    expectPrivate(response);
    expect(await response.json()).toMatchObject({ error: "invalid_token" });
  });

  it("is checked on every call, so revoking takes effect at once", async () => {
    const { user, token } = await mcpUser(db);
    const { client } = await connect(token);
    await data(client, "get_profile");
    await revokeAllTokens(db, user.id, "mcp");
    await expect(client.callTool({ name: "get_profile" })).rejects.toThrow();
  });

  it("answers 500 without the token hash when the lookup fails", async () => {
    const token = await freshToken();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await db.execute(sql`alter table auth_tokens rename to auth_tokens_hidden`);
    try {
      const response = await send("POST", bearer(token));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "Something went wrong.", code: "INTERNAL" });
      const logged = log.mock.calls.flat().join("\n");
      expect(logged).toContain(`[${response.headers.get("x-request-id")}] POST /mcp`);
      expect(logged).not.toContain(hashToken(token));
      expect(logged).not.toContain(token);
    } finally {
      await db.execute(sql`alter table auth_tokens_hidden rename to auth_tokens`);
      log.mockRestore();
    }
  });
});

describe("Origin", () => {
  const from = async (origin: string, token?: string) =>
    send("POST", { origin, ...(token && bearer(token)) });

  it.each(["https://evil.example", "http://localhost.evil.example", "null"])(
    "refuses %s with 403, with or without a token",
    async (origin) => {
      for (const token of [await freshToken(), undefined]) {
        const response = await from(origin, token);
        expect(response.status).toBe(403);
        expectPrivate(response);
      }
    },
  );

  it.each(["http://localhost:3000", "http://127.0.0.1:6274", "http://[::1]:8080"])(
    "allows %s",
    async (origin) => {
      const response = await from(origin, await freshToken());
      expect(response.status).toBe(200);
      await response.text();
    },
  );

  it("allows the hostnames in MCP_ALLOWED_ORIGINS", async () => {
    const token = await freshToken();
    vi.stubEnv("MCP_ALLOWED_ORIGINS", " App.Example.com , other.example");
    try {
      for (const origin of ["https://app.example.com", "https://other.example:8443"]) {
        const response = await from(origin, token);
        expect(response.status).toBe(200);
        await response.text();
      }
      expect((await from("https://evil.example", token)).status).toBe(403);
    } finally {
      vi.stubEnv("MCP_ALLOWED_ORIGINS", "");
    }
    expect((await from("https://app.example.com", token)).status).toBe(403);
  });
});
