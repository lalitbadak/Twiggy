"use client";

// The chat lives above the pages, so it survives a visit to the menu or the order history.
import { Chat, useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { createContext, useContext, useState, type ReactNode } from "react";
import { recentText } from "@/lib/web/recent";

/** How a reply ended when it didn't end whole and no error says so. */
export type Ending = "stopped" | "lost";

interface Session {
  chat: Chat<UIMessage>;
  ending: Ending | undefined;
  dismiss: () => void;
}

const ChatContext = createContext<Session | null>(null);

/** A refusal from the route arrives as JSON. It means the message was never taken. */
function isRefusal(error: Error): boolean {
  try {
    return "code" in (JSON.parse(error.message) as object);
  } catch {
    return false;
  }
}

export function ChatProvider({ children }: { children: ReactNode }) {
  const [ending, setEnding] = useState<Ending>();
  const [chat] = useState(() => {
    // Told to the server with the next message, so a "yes" can't answer an unseen question.
    let interrupted = false;
    let refused = false;
    return new Chat<UIMessage>({
      transport: new DefaultChatTransport({
        api: "/api/genie",
        prepareSendMessagesRequest: ({ id, messages }) => {
          refused = false;
          setEnding(undefined);
          return {
            body: { id, messages: recentText(messages), ...(interrupted && { interrupted }) },
          };
        },
      }),
      onError: (error) => {
        refused = isRefusal(error);
      },
      onFinish: ({ isAbort, isDisconnect, isError, finishReason }) => {
        if (isError && refused) return;
        interrupted = isAbort || isDisconnect || isError || !finishReason;
        if (isAbort) setEnding("stopped");
        else if (interrupted && !isError) setEnding("lost");
      },
    });
  });
  return (
    <ChatContext value={{ chat, ending, dismiss: () => setEnding(undefined) }}>
      {children}
    </ChatContext>
  );
}

export function useGenieChat() {
  const session = useContext(ChatContext);
  if (!session) throw new Error("useGenieChat needs a ChatProvider");
  const { chat, ending, dismiss } = session;
  const state = useChat({ chat });
  return {
    ...state,
    ending,
    /** Closes whatever the last reply left on screen. */
    dismiss: () => {
      state.clearError();
      dismiss();
    },
  };
}
