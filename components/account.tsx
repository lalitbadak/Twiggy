"use client";

// The MCP token and logging out.
import { useState } from "react";
import { api, fullLoad, messageOf } from "@/lib/web/api";

export function McpAccess() {
  const [token, setToken] = useState<{ value: string; url: string; expires: string }>();
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setNote(undefined);
    try {
      await work();
    } catch (error) {
      setNote(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  const create = () =>
    run(async () => {
      const made = await api<{ token: string; expiresAt: string }>("/api/auth/mcp-token", {
        method: "POST",
      });
      const expires = new Date(made.expiresAt).toLocaleDateString("en-IN", {
        dateStyle: "medium",
      });
      setToken({ value: made.token, url: `${window.location.origin}/mcp`, expires });
    });

  const revoke = () =>
    run(async () => {
      await api("/api/auth/mcp-token", { method: "DELETE" });
      setToken(undefined);
      setNote("All your MCP tokens are revoked.");
    });

  return (
    <section className="card !border-violet-400/20">
      <h2 className="text-base font-semibold sm:text-lg">Connect another assistant</h2>
      <p className="mt-1 text-sm text-muted">
        An MCP client such as Claude Desktop or Cursor can order for you with a token. It is
        shown once.
      </p>
      {token && (
        <dl className="mt-3 space-y-2 text-sm">
          <div>
            <dt className="label">Server URL</dt>
            <dd className="font-mono text-xs break-all">{token.url}</dd>
          </div>
          <div>
            <dt className="label">Bearer token, valid until {token.expires}</dt>
            <dd
              data-testid="mcp-token"
              className="pop rounded-xl border border-amber/40 bg-amber/10 p-3 font-mono text-xs
                break-all"
            >
              {token.value}
            </dd>
          </div>
        </dl>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn-primary" disabled={busy} onClick={create}>
          Create token
        </button>
        {token && (
          <button
            className="btn-ghost"
            onClick={() => void navigator.clipboard.writeText(token.value)}
          >
            Copy token
          </button>
        )}
        <button className="btn-ghost" disabled={busy} onClick={revoke}>
          Revoke all tokens
        </button>
      </div>
      {note && <p className="mt-2 text-sm text-muted">{note}</p>}
    </section>
  );
}

export function LogoutButton() {
  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    fullLoad("/login");
  }
  return (
    <button className="btn-ghost shrink-0 whitespace-nowrap" onClick={() => void logout()}>
      Log out
    </button>
  );
}
