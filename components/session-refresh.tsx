"use client";

// Another tab may have changed the profile or signed in as someone else. On the way back to this
// one the server parts are drawn again. What the client holds, the chat included, stays.
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { api } from "@/lib/web/api";

export function SessionRefresh() {
  const router = useRouter();
  useEffect(() => {
    let asking = false; // coming back fires both events
    const refresh = async () => {
      if (asking || document.visibilityState !== "visible") return;
      asking = true;
      try {
        // A refresh that can't reach the server reloads the page and loses the chat, so ask first.
        // A signed-out answer goes to the login page from here.
        await api("/api/profile");
        router.refresh();
      } catch {
        // Offline or a server fault: the screen stays as it is.
      } finally {
        asking = false;
      }
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);
  return null;
}
