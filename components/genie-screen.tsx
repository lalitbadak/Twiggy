"use client";

import { getToolName, isToolUIPart, type UIMessage } from "ai";
import Link from "next/link";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import type { CartView } from "@/lib/commerce/cart";
import type { OrderView, PreviewData } from "@/lib/commerce/orders";
import { fullLoad } from "@/lib/web/api";
import { rupees } from "@/lib/web/format";
import { useLive } from "@/lib/web/use-live";
import { CartPanel } from "./cart-panel";
import { useGenieChat } from "./chat-provider";
import { ToolTrace } from "./tool-trace";

const MAX_MESSAGE = 1000;
const SORRY = "Genie could not finish that. Please try again.";
const CHECK = "Your cart and orders here show what actually happened.";
const SLOW_DOWN = "Too many messages in a short time. Try again in a few minutes.";

/** The route's refusals arrive as a JSON body in the error's message. */
function refusalOf(error: Error | undefined): { error?: string; code?: string } {
  if (!error) return {};
  try {
    return JSON.parse(error.message) as { error?: string; code?: string };
  } catch {
    return {};
  }
}

/** `writing` is set while this reply is still streaming. */
function Message({ message, writing }: { message: UIMessage; writing: boolean }) {
  if (message.role === "user") {
    return (
      <li className="ml-10 self-end rounded-2xl rounded-br-md bg-amber px-4 py-2 text-sm text-char">
        {message.parts.map((part) => (part.type === "text" ? part.text : "")).join("")}
      </li>
    );
  }
  return (
    <li className="mr-6 space-y-2" data-testid="genie-reply">
      {message.parts.map((part, i) => {
        if (part.type === "text") {
          return (
            <p key={i} className="rounded-2xl rounded-bl-md bg-raised px-4 py-2 text-sm whitespace-pre-wrap">
              {part.text}
            </p>
          );
        }
        if (!isToolUIPart(part)) return null;
        const output = part.state === "output-available" ? part.output : undefined;
        const ended =
          part.state === "output-error"
            ? "not run"
            : writing
              ? undefined
              : "stopped before it answered";
        return <ToolTrace key={i} name={getToolName(part)} output={output} ended={ended} />;
      })}
    </li>
  );
}

export function GenieScreen() {
  const { messages, sendMessage, stop, status, error, ending, dismiss } = useGenieChat();
  const cart = useLive<CartView>("/api/cart");
  const orders = useLive<{ orders: OrderView[] }>("/api/orders?limit=3");
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const busy = status === "submitted" || status === "streaming";

  const results = messages.flatMap((message) =>
    message.parts.flatMap((part) =>
      isToolUIPart(part) && part.state === "output-available" ? [part] : [],
    ),
  );
  // Once Genie has placed an order, the previews before it are used up.
  const placedAt = results.findLastIndex(
    (part) => getToolName(part) === "place_order" && "order_id" in (part.output as object),
  );
  const preview = results
    .slice(placedAt + 1)
    .filter((part) => getToolName(part) === "preview_order")
    .map((part) => part.output as Partial<PreviewData>)
    .findLast((output) => output.confirmation_id) as PreviewData | undefined;

  // A tool result may mean something changed, so fetch now rather than at the next tick.
  const { refresh: refreshCart } = cart;
  const { refresh: refreshOrders } = orders;
  useEffect(() => {
    void refreshCart();
    void refreshOrders();
  }, [results.length, busy, refreshCart, refreshOrders]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages]);

  const refusal = refusalOf(error);
  useEffect(() => {
    if (refusal.code === "UNAUTHORIZED") fullLoad("/login");
  }, [refusal.code]);

  function send(event: SubmitEvent) {
    event.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    setText("");
    void sendMessage({ text: message });
  }

  const active = orders.data?.orders.find(
    (order) => order.status !== "DELIVERED" && order.status !== "CANCELLED",
  );

  const problem = error
    ? refusal.code === "RATE_LIMITED"
      ? SLOW_DOWN
      : (refusal.error ?? `${SORRY} ${CHECK}`)
    : ending === "lost"
      ? `The connection dropped before Genie finished. ${CHECK}`
      : undefined;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <section className="card flex h-[calc(100vh-11rem)] min-h-[28rem] flex-col">
        <h1 className="text-2xl font-semibold">What are we eating?</h1>
        <p className="mt-1 text-sm text-muted">
          Ask in English or Hinglish. Genie asks before it changes or orders anything you did
          not ask for.
        </p>
        <ul className="mt-4 flex flex-1 flex-col gap-3 overflow-y-auto" aria-live="polite">
          {messages.map((message, i) => (
            <Message
              key={message.id}
              message={message}
              writing={busy && i === messages.length - 1}
            />
          ))}
          {status === "submitted" && <li className="text-xs text-muted">Genie is thinking…</li>}
          {ending === "stopped" && <li className="text-xs text-muted">Stopped. {CHECK}</li>}
          <li aria-hidden>
            <div ref={end} />
          </li>
        </ul>
        {problem && (
          <div className="mt-3 flex items-center gap-2">
            <p role="alert" className="problem flex-1">
              {problem}
            </p>
            <button type="button" className="btn-ghost" onClick={dismiss}>
              Dismiss
            </button>
          </div>
        )}
        <form onSubmit={send} className="mt-3 flex gap-2">
          <input
            className="field"
            aria-label="Message Genie"
            placeholder="Something spicy under ₹300…"
            maxLength={MAX_MESSAGE}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {/* Keyed, so a click on Stop can't land on a submit button and send the next draft. */}
          {busy ? (
            <button key="stop" type="button" className="btn-ghost" onClick={() => void stop()}>
              Stop
            </button>
          ) : (
            <button key="send" className="btn-primary" disabled={!text.trim()}>
              Send
            </button>
          )}
        </form>
      </section>

      <aside className="space-y-5">
        <CartPanel cart={cart} suggested={preview} onChange={refreshOrders} />
        {active && (
          <section className="card" data-testid="active-order">
            <h2 className="text-lg font-semibold">On the way</h2>
            <p className="mt-1 text-sm">
              {active.restaurant.name} · {rupees(active.total)}
            </p>
            <p className="text-sm text-amber first-letter:uppercase">
              {active.status.replaceAll("_", " ").toLowerCase()} · {active.minutes_remaining} min left
            </p>
            <Link href="/orders" className="mt-2 inline-block text-xs text-muted underline">
              All orders
            </Link>
          </section>
        )}
      </aside>
    </div>
  );
}
