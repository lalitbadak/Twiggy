"use client";

import { getToolName, isToolUIPart, type UIMessage } from "ai";
import Link from "next/link";
import { Fragment, useEffect, useRef, useState, type ReactNode, type SubmitEvent } from "react";
import type { CartView } from "@/lib/commerce/cart";
import type { OrderView, PreviewData } from "@/lib/commerce/orders";
import { fullLoad } from "@/lib/web/api";
import { rupees } from "@/lib/web/format";
import { useLive } from "@/lib/web/use-live";
import { useVoice } from "@/lib/voice/use-voice";
import { CartPanel } from "./cart-panel";
import { useGenieChat } from "./chat-provider";
import { ToolTrace, traceLine } from "./tool-trace";

const MAX_MESSAGE = 1000;
/** Offered before the first message: one shows Hinglish, one asks about the time of day. */
const STARTERS = ["300 ke andar kuch veg aur spicy dikhao", "What's good right now?"];
const SORRY = "Genie could not finish that. Please try again.";
const CHECK = "Your cart and orders here show what actually happened.";
const SLOW_DOWN = "Too many messages in a short time. Try again in a few minutes.";

/** What the server said went wrong, if the words are its own. Anything else is not shown. */
const reason = (error: Error) =>
  error.message.startsWith("Genie could not finish that.") ? error.message : SORRY;

/** The route's refusals arrive as a JSON body in the error's message. */
function refusalOf(error: Error | undefined): { error?: string; code?: string } {
  if (!error) return {};
  try {
    return JSON.parse(error.message) as { error?: string; code?: string };
  } catch {
    return {};
  }
}

// The Markdown a reply may use: bold, italic, inline code, lists and line breaks. It is built
// from React elements only, so markup in a reply is shown as text and never run.
type Block =
  | { kind: "p"; lines: string[] }
  | { kind: "ul" | "ol"; start: number; items: string[][] };

const BULLET = /^[-*+•]\s+(.*)$/;
const NUMBERED = /^(\d{1,3})[.)]\s+(.*)$/;
const HEADING = /^#{1,6}\s+(.*)$/;
/** Code, then bold in either spelling, then italic. */
const INLINE =
  /`([^`\n]+)`|\*\*(?=\S)(.+?)(?<=\S)\*\*|(?<!\w)__(?=\S)(.+?)(?<=\S)__(?!\w)|(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![\w*])/g;

/** A link or image, shown as its words alone. */
const LINK = /!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g;
/** The line under a table's headings, such as |---|:--:| */
const DIVIDER = /^(?=.*\|)(?=.*-)[|:\s-]+$/;
/** A table row as one plain line. */
const cells = (row: string) =>
  row
    .split("|")
    .map((cell) => cell.trim())
    .filter(Boolean)
    .join(" · ");

function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  /** A blank line ends a paragraph, but not a list that goes on after it. */
  let gap = false;
  let table = false;
  const source = text.replace(LINK, "$1").replaceAll("***", "**");
  for (const raw of source.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) {
      gap = true;
      table = false;
      continue;
    }
    const last = blocks.at(-1);
    if (DIVIDER.test(line)) {
      // Headings with no leading bar were read as text before this showed they were a table's.
      if (!table && last?.kind === "p") last.lines.push(cells(last.lines.pop()!));
      table = true;
      continue;
    }
    if (line.startsWith("|") || (table && line.includes("|"))) line = cells(line);
    else table = false;
    if (!line) continue;
    const list = last && last.kind !== "p" ? last : undefined;
    const numbered = NUMBERED.exec(line);
    const bullet = numbered ? null : BULLET.exec(line);
    if (list && /^\s{2,}/.test(raw)) {
      // Indented under an item: the details of that dish, not an item of its own.
      list.items.at(-1)!.push(bullet ? bullet[1] : line);
    } else if (numbered || bullet) {
      const kind = numbered ? "ol" : "ul";
      const item = [numbered ? numbered[2] : bullet![1]];
      if (list?.kind === kind) list.items.push(item);
      else blocks.push({ kind, start: numbered ? Number(numbered[1]) : 1, items: [item] });
    } else {
      const heading = HEADING.exec(line);
      const content = heading ? `**${heading[1].replaceAll("**", "")}**` : line;
      if (last?.kind === "p" && !gap && !heading) last.lines.push(content);
      else blocks.push({ kind: "p", lines: [content] });
    }
    gap = false;
  }
  return blocks;
}

/** A marker with no partner, as while a reply is still streaming, is not shown. */
const unmarked = (text: string) => text.replaceAll("**", "").replaceAll("`", "");

function inline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(INLINE)) {
    const [whole, code, bold, underlined, italic] = match;
    const key = match.index;
    if (key > at) nodes.push(unmarked(text.slice(at, key)));
    if (code !== undefined) {
      nodes.push(
        <code key={key} className="font-mono text-amber">
          {code}
        </code>,
      );
    } else if (italic !== undefined) {
      nodes.push(<em key={key}>{inline(italic)}</em>);
    } else {
      nodes.push(
        <strong key={key} className="font-semibold">
          {inline(bold ?? underlined)}
        </strong>,
      );
    }
    at = key + whole.length;
  }
  if (at < text.length) nodes.push(unmarked(text.slice(at)));
  return nodes;
}

const broken = (lines: string[]) =>
  lines.map((line, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {inline(line)}
    </Fragment>
  ));

export function Markdown({ text }: { text: string }) {
  return blocksOf(text).map((block, i) => {
    if (block.kind === "p") return <p key={i}>{broken(block.lines)}</p>;
    const items = block.items.map((item, j) => <li key={j}>{broken(item)}</li>);
    return block.kind === "ul" ? (
      <ul key={i} className="list-disc space-y-1 pl-5">
        {items}
      </ul>
    ) : (
      <ol key={i} start={block.start} className="list-decimal space-y-1 pl-5">
        {items}
      </ol>
    );
  });
}

/** `writing` is set while this reply is still streaming. */
export function Message({ message, writing }: { message: UIMessage; writing: boolean }) {
  if (message.role === "user") {
    return (
      <li
        className="pop ml-10 self-end rounded-2xl rounded-br-md border border-violet-400/25
          bg-mine px-4 py-2.5 text-sm leading-relaxed break-words text-white"
      >
        {message.parts.map((part) => (part.type === "text" ? part.text : "")).join("")}
      </li>
    );
  }
  const traces = message.parts.map((part) => {
    if (!isToolUIPart(part)) return null;
    const output = part.state === "output-available" ? part.output : undefined;
    const ended =
      part.state === "output-error"
        ? "not run"
        : writing
          ? undefined
          : "stopped before it answered";
    return traceLine(getToolName(part), output, ended);
  });
  return (
    <li className="mr-6 space-y-2" data-testid="genie-reply">
      {message.parts.map((part, i) => {
        if (part.type === "text") {
          if (!part.text.trim()) return null;
          return (
            <div
              key={i}
              className="pop space-y-2 rounded-2xl rounded-bl-md border border-line bg-theirs px-4
                py-2.5 text-sm leading-relaxed break-words"
            >
              <Markdown text={part.text} />
            </div>
          );
        }
        const line = traces[i];
        // Calls that read the same are one line, where the first of them was made.
        if (!line || traces.findIndex((other) => other?.text === line.text) !== i) return null;
        const times = traces.filter((other) => other?.text === line.text).length;
        return <ToolTrace key={i} {...line} times={times} />;
      })}
    </li>
  );
}

const SparkIcon = () => (
  <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="currentColor">
    <path d="M11 3l1.9 5.6 5.6 1.9-5.6 1.9L11 18l-1.9-5.6-5.6-1.9 5.6-1.9zM18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />
  </svg>
);

const MicIcon = () => (
  <svg
    aria-hidden
    viewBox="0 0 24 24"
    className="size-5"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
  >
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
);

/** How long the mic has been recording. */
function Elapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const tick = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 250);
    return () => clearInterval(tick);
  }, []);
  return <span aria-hidden>0:{String(seconds).padStart(2, "0")}</span>;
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

  const last = messages.at(-1);
  const voice = useVoice({
    text,
    setText,
    longest: MAX_MESSAGE,
    reply:
      !busy && last?.role === "assistant"
        ? {
            id: last.id,
            text: last.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n"),
          }
        : undefined,
    failed: Boolean(error) || ending !== undefined,
    busy,
  });
  const noMic =
    voice.canListen === false
      ? "Voice input isn't supported in this browser. You can type."
      : undefined;

  /** The one way a message leaves: the box and the starter both use it. */
  function ask(message: string) {
    if (!message || busy) return;
    voice.quiet();
    void sendMessage({ text: message });
  }

  function send(event: SubmitEvent) {
    event.preventDefault();
    const message = text.trim();
    // Enter must not send the box without the words still on their way to it.
    if (!message || busy || voice.pending) return;
    setText("");
    ask(message);
  }

  const active = orders.data?.orders.find(
    (order) => order.status !== "DELIVERED" && order.status !== "CANCELLED",
  );

  const problem = error
    ? refusal.code === "RATE_LIMITED"
      ? SLOW_DOWN
      : (refusal.error ?? `${reason(error)} ${CHECK}`)
    : ending === "lost"
      ? `The connection dropped before Genie finished. ${CHECK}`
      : undefined;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <section className="card flex h-[calc(100dvh-var(--header)-3rem)] min-h-[30rem] flex-col">
        {/* The voice controls sit beside the title, and below the intro on a phone. */}
        <header className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-b border-line pb-3">
          <h1 className="col-start-1 row-start-1 self-center text-2xl font-semibold">
            What are we eating?
          </h1>
          {voice.canSpeak && (
            <div
              className="col-span-2 row-start-3 mt-2 flex gap-2 justify-self-end sm:col-span-1
                sm:col-start-2 sm:row-start-1 sm:mt-0"
            >
              {voice.speaking && (
                <button type="button" className="btn-ghost text-xs" onClick={voice.stopSpeaking}>
                  Stop voice
                </button>
              )}
              <button
                type="button"
                className={`btn-ghost text-xs ${
                  voice.replies ? "!border-amber/70 !text-white" : ""
                } ${voice.state === "speaking" ? "speaking" : ""}`}
                onClick={voice.toggleReplies}
              >
                <span
                  aria-hidden
                  className={`size-1.5 rounded-full ${voice.replies ? "bg-amber" : "bg-muted/60"}`}
                />
                Voice replies: {voice.replies ? "on" : "off"}
              </button>
            </div>
          )}
          <p className="col-span-2 row-start-2 mt-1 text-sm text-muted">
            Ask in English or Hinglish. Genie asks before it changes or orders anything you did
            not ask for.
          </p>
        </header>
        <ul className="mt-3 flex flex-1 flex-col gap-3 overflow-y-auto pr-1" aria-live="polite">
          {messages.length === 0 && (
            <li className="pop m-auto flex max-w-xs flex-col items-center gap-3 px-4 text-center">
              <span
                className="flex size-12 items-center justify-center rounded-full border
                  border-amber/30 bg-amber/10 text-amber shadow-[0_0_24px_rgb(255_102_30/0.25)]"
              >
                <SparkIcon />
              </span>
              <span className="text-sm text-muted">Tell me a dish, a budget or a mood.</span>
            </li>
          )}
          {messages.map((message, i) => (
            <Message
              key={message.id}
              message={message}
              writing={busy && i === messages.length - 1}
            />
          ))}
          {status === "submitted" && (
            <li className="beat text-xs text-muted">Genie is thinking…</li>
          )}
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
        {messages.length === 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {STARTERS.map((starter) => (
              <button
                key={starter}
                type="button"
                className="btn-ghost !border-amber/25 !py-1.5 text-xs"
                disabled={busy}
                onClick={() => ask(starter)}
              >
                {starter}
              </button>
            ))}
          </div>
        )}
        <div className="relative mt-3" data-voice={voice.state}>
          {/* Floats over what is above, so showing it moves nothing. */}
          {(voice.recording || voice.writing || voice.hint) && (
            <p
              role="status"
              className="pop pointer-events-none absolute inset-x-0 bottom-full mb-2 rounded-xl
                border border-amber/40 bg-raised px-3 py-2 text-xs text-cream shadow-lg"
            >
              {voice.recording ? (
                <span className="flex items-center gap-2">
                  <span aria-hidden className="beat size-2 rounded-full bg-coral" />
                  Recording. Press the mic again to stop.
                  <Elapsed />
                </span>
              ) : voice.writing ? (
                "Writing that down…"
              ) : (
                voice.hint
              )}
            </p>
          )}
          <form onSubmit={send} className="flex gap-2">
            <button
              type="button"
              className={`${voice.listening ? "btn-primary listening" : "btn-ghost"} size-10
                shrink-0 !p-0`}
              aria-label={noMic ?? (voice.listening ? "Stop listening" : "Speak your message")}
              title={noMic}
              disabled={busy || !voice.canListen || voice.writing}
              onClick={voice.toggleMic}
            >
              <MicIcon />
            </button>
            <input
              className="field min-w-0 flex-1 !rounded-full sm:!px-4"
              aria-label="Message Genie"
              placeholder="Something spicy under ₹300…"
              maxLength={MAX_MESSAGE}
              value={text}
              onChange={(event) => {
                voice.stopListening();
                setText(event.target.value);
              }}
            />
            {/* Keyed, so a click on Stop can't land on a submit button and send the next draft. */}
            {busy ? (
              <button key="stop" type="button" className="btn-ghost" onClick={() => void stop()}>
                Stop
              </button>
            ) : (
              <button
                key="send"
                className="btn-primary px-5"
                disabled={!text.trim() || voice.pending}
              >
                Send
              </button>
            )}
          </form>
        </div>
      </section>

      <aside className="space-y-5">
        <CartPanel cart={cart} suggested={preview} onChange={refreshOrders} />
        {active && (
          <section className="card enter" data-testid="active-order">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <span aria-hidden className="beat size-2 rounded-full bg-amber" />
              On the way
            </h2>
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
