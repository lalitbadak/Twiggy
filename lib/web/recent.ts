import type { UIMessage } from "ai";

/** The new message and the 20 before it, which is all /api/genie reads. */
export const SENT_MESSAGES = 21;
export const SENT_CHARS = 2000;

/** Only the text is sent, never what a tool returned, so a long chat stays a small request. */
export function recentText(messages: UIMessage[]) {
  return messages
    .flatMap(({ role, parts }) => {
      const text = parts
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n")
        .trim()
        .slice(0, SENT_CHARS);
      return text ? [{ role, parts: [{ type: "text" as const, text }] }] : [];
    })
    .slice(-SENT_MESSAGES);
}
