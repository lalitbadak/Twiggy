// POST /api/genie: who is asking, what they sent, and whether they may ask again yet.
import { createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { STATUS } from "../api/respond";
import { failure, isJsonRequest, tooMany } from "../auth/http";
import { consume, LIMITS } from "../auth/rate-limit";
import { userFromSession } from "../auth/request";
import { getProfile } from "../commerce/profile";
import type { Db } from "../db";
import { genieReply, MAX_HISTORY, type PastMessage } from "./chat";
import { genieModel } from "./model";

export const MAX_MESSAGE = 1000;
const MAX_PAST_MESSAGE = 2000;
const MAX_BODY = 500_000;

/** What useChat sends. Only text is read: tool results from a browser are never trusted. */
const chatBody = z.object({
  id: z.string().min(1).max(100),
  messages: z
    .array(
      z.object({
        role: z.string(),
        parts: z.array(z.object({ type: z.string(), text: z.string().optional() })),
      }),
    )
    .min(1),
  /** The last reply was stopped or lost on the way, so its question was never seen. */
  interrupted: z.boolean().optional(),
});

type Parts = z.infer<typeof chatBody>["messages"][number]["parts"];

const textOf = (parts: Parts) =>
  parts
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n")
    .trim();

const invalid = (message: string) => failure(400, "INVALID_INPUT", message);

async function readChat(request: Request) {
  if (!isJsonRequest(request)) return null;
  const raw = await request.text();
  if (raw.length > MAX_BODY) return null;
  try {
    return chatBody.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}

export async function handleGenie(
  db: Db,
  request: Request,
  requestId: string,
): Promise<Response> {
  // The web session only. A bearer token is for /mcp and the commerce API.
  const user = await userFromSession(db, request);
  if (!user) return failure(401, "UNAUTHORIZED", "Sign in first.");

  const chat = await readChat(request);
  const last = chat?.messages.at(-1);
  const message = last?.role === "user" ? textOf(last.parts) : "";
  if (!chat || !message) return invalid("Send a chat that ends with a message from you.");
  if (message.length > MAX_MESSAGE) {
    return invalid(`Keep a message under ${MAX_MESSAGE} characters.`);
  }

  const model = genieModel();
  if (!model) return failure(503, "GENIE_UNAVAILABLE", "Genie is not set up on this server.");
  const ctx = { db, user: { id: user.id } };
  const profile = await getProfile(ctx);
  if (!profile.ok) return failure(STATUS[profile.code], profile.code, profile.message);
  const attempt = await consume(db, LIMITS.genie, user.id);
  if (!attempt.allowed) return tooMany(attempt.retryAfterSeconds);

  const history = chat.messages
    .slice(0, -1)
    .flatMap(({ role, parts }): PastMessage[] => {
      const text = textOf(parts).slice(0, MAX_PAST_MESSAGE);
      return (role === "user" || role === "assistant") && text ? [{ role, text }] : [];
    })
    .slice(-MAX_HISTORY);

  const stream = genieReply({
    ctx,
    model,
    requestId,
    chatId: chat.id,
    message,
    history,
    profile: profile.data,
    interrupted: chat.interrupted,
    signal: request.signal,
  });
  return createUIMessageStreamResponse({
    stream,
    headers: { "Cache-Control": "no-store, no-transform" },
  });
}
