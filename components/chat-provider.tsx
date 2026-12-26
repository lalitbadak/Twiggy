"use client";

// The chat lives above the pages, so it survives a visit to the menu or the order history.
import { Chat, useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { createContext, useContext, useState, type ReactNode } from "react";
import { recentText } from "@/lib/web/recent";

const ChatContext = createContext<Chat<UIMessage> | null>(null);

export function ChatProvider({ children }: { children: ReactNode }) {
  const [chat] = useState(
    () =>
      new Chat<UIMessage>({
        transport: new DefaultChatTransport({
          api: "/api/genie",
          prepareSendMessagesRequest: ({ id, messages }) => ({
            body: { id, messages: recentText(messages) },
          }),
        }),
      }),
  );
  return <ChatContext value={chat}>{children}</ChatContext>;
}

export function useGenieChat() {
  const chat = useContext(ChatContext);
  if (!chat) throw new Error("useGenieChat needs a ChatProvider");
  return useChat({ chat });
}
