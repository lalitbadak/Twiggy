"use client";

import { useState, type SubmitEvent } from "react";
import { api, fullLoad, messageOf } from "@/lib/web/api";

export function LoginForm() {
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setProblem(undefined);
    try {
      await api(`/api/auth/${signup ? "signup" : "login"}`, { method: "POST", body });
      fullLoad(signup ? "/profile" : "/");
    } catch (error) {
      setProblem(messageOf(error));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} method="post" className="card space-y-4">
      <div className="flex gap-1 rounded-full border border-line p-1 text-sm">
        {[false, true].map((mode) => (
          <button
            key={String(mode)}
            type="button"
            aria-pressed={signup === mode}
            onClick={() => setSignup(mode)}
            className={`flex-1 cursor-pointer rounded-full py-1.5 ${
              signup === mode ? "bg-amber text-char" : "text-muted"
            }`}
          >
            {mode ? "Sign up" : "Log in"}
          </button>
        ))}
      </div>
      <label className="block">
        <span className="label">Email</span>
        <input className="field" name="email" type="email" autoComplete="email" required />
      </label>
      <label className="block">
        <span className="label">Password</span>
        <input
          className="field"
          name="password"
          type="password"
          autoComplete={signup ? "new-password" : "current-password"}
          minLength={signup ? 8 : 1}
          maxLength={128}
          required
        />
      </label>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      <button className="btn-primary w-full" disabled={busy}>
        {signup ? "Create account" : "Log in to Twiggy"}
      </button>
    </form>
  );
}
