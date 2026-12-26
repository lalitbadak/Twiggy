import { OAuthError, OAuthErrorCode, type OAuthTokenVerifier } from "@modelcontextprotocol/server";
import type { Db } from "../db";
import { findUserByToken, TOKEN_TTL_MS } from "./tokens";

export const SESSION_COOKIE = "twg_session";

export function sessionTokenFrom(request: Request): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === SESSION_COOKIE) return value.join("=") || null;
  }
  return null;
}

export function bearerTokenFrom(request: Request): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "");
  return match?.[1] ?? null;
}

/** Web and API routes. Accepts only session tokens, only from the cookie. */
export async function userFromSession(db: Db, request: Request, now = new Date()) {
  const token = sessionTokenFrom(request);
  if (!token) return null;
  return (await findUserByToken(db, token, "session", now))?.user ?? null;
}

/** MCP requests. Accepts only MCP tokens, only from the Authorization header. */
export async function userFromBearer(db: Db, request: Request, now = new Date()) {
  const token = bearerTokenFrom(request);
  if (!token) return null;
  return (await findUserByToken(db, token, "mcp", now))?.user ?? null;
}

function cookie(value: string, maxAgeSeconds: number): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export const sessionCookie = (token: string) => cookie(token, TOKEN_TTL_MS / 1000);
export const clearedSessionCookie = () => cookie("", 0);

/** For the MCP SDK's bearer helpers. The SDK rejects a result without `expiresAt` in seconds. */
export function mcpTokenVerifier(db: Db): OAuthTokenVerifier {
  return {
    async verifyAccessToken(token) {
      const found = await findUserByToken(db, token, "mcp");
      if (!found) throw new OAuthError(OAuthErrorCode.InvalidToken, "Invalid or expired token");
      return {
        token,
        clientId: found.user.id,
        scopes: [],
        expiresAt: Math.floor(found.expiresAt.getTime() / 1000),
      };
    },
  };
}
