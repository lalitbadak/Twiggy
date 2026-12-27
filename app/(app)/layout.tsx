import type { ReactNode } from "react";
import { ChatProvider } from "@/components/chat-provider";
import { Nav } from "@/components/nav";
import { SafetyStrip } from "@/components/safety-strip";
import { SessionRefresh } from "@/components/session-refresh";
import { safetyText } from "@/lib/web/format";
import { requireUser } from "@/lib/web/session";

/** Every signed-in screen: the Safety Strip, the navigation and the chat. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  return (
    <ChatProvider key={user.id}>
      <SessionRefresh />
      <div className="sticky top-0 z-10 border-b border-line bg-char/85 backdrop-blur-lg">
        <SafetyStrip text={safetyText(user)} />
        <Nav />
      </div>
      <main className="enter-page mx-auto max-w-6xl px-4 py-6">{children}</main>
    </ChatProvider>
  );
}
