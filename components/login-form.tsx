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
    <form onSubmit={submit} method="post" className="card space-y-4 sm:!p-7">
      <div className="relative grid grid-cols-2 rounded-full border border-line bg-char p-1 text-sm">
        {/* One pill that slides to the chosen side. */}
        <span
          aria-hidden
          className={`absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-linear-to-b
            from-amber to-ember shadow-[0_2px_12px_rgb(255_98_31/0.4)] transition-transform
            duration-300 ${signup ? "translate-x-full" : ""}`}
        />
        {[false, true].map((mode) => (
          <button
            key={String(mode)}
            type="button"
            aria-pressed={signup === mode}
            onClick={() => setSignup(mode)}
            className={`relative cursor-pointer rounded-full py-1.5 transition-colors ${
              signup === mode ? "font-medium text-char" : "text-muted hover:text-white"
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
