// The /mcp endpoint: Streamable HTTP with no sessions. Each request is checked and served on
// its own.
import {
  bearerAuthChallengeResponse,
  createMcpHandler,
  localhostAllowedOrigins,
  OAuthError,
  originValidationResponse,
  verifyBearerToken,
} from "@modelcontextprotocol/server";
import { describeError } from "../api/respond";
import { mcpTokenVerifier } from "../auth/request";
import type { Db } from "../db";
import { createServer } from "./server";

/**
 * Against DNS rebinding (P29). Browsers send an Origin header, and its hostname must be on this
 * list. Other clients send none and pass.
 */
function allowedOrigins(): string[] {
  const extra = (process.env.MCP_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  return [...localhostAllowedOrigins(), ...extra];
}

/** Keeps every answer out of caches. no-transform stops a proxy from holding back a stream. */
function uncached(response: Response): Response {
  response.headers.set("Cache-Control", "no-store, no-transform");
  return response;
}

export async function handleMcp(db: Db, request: Request, requestId: string): Promise<Response> {
  const rejected = originValidationResponse(request, allowedOrigins());
  if (rejected) return uncached(rejected);

  let userId: string;
  try {
    // The token is checked on every request, so a revoked one stops working at once.
    const auth = await verifyBearerToken(request.headers.get("authorization"), {
      verifier: mcpTokenVerifier(db),
    });
    userId = auth.clientId;
  } catch (error) {
    if (!(error instanceof OAuthError)) throw error;
    return uncached(bearerAuthChallengeResponse(error));
  }

  let problem: Error | undefined;
  const handler = createMcpHandler(
    () => createServer({ db, user: { id: userId } }, requestId),
    // No tool list ever changes, so there is nothing to subscribe to.
    { maxSubscriptions: 0, onerror: (error) => (problem = error) },
  );
  const response = await handler.fetch(request);
  // The other errors are the client's own mistakes.
  if (problem && response.status >= 500) {
    console.error(`[${requestId}] ${request.method} /mcp ${describeError(problem)}`);
  }
  return uncached(response);
}
