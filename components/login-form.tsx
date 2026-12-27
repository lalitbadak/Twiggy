"use client";

import { useRef, useState, type SubmitEvent } from "react";
import { api, fullLoad, messageOf } from "@/lib/web/api";

type Problems = Partial<Record<"email" | "password", string>>;

/** Said before a round trip. The server stays the judge: nothing here is stricter than it. */
function check(email: string, password: string, signup: boolean): Problems {
  const problems: Problems = {};
  if (!email) problems.email = "Enter your email.";
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    problems.email = "Enter a valid email, like name@example.com.";
  }
  if (!password) problems.password = "Enter your password.";
  else if (signup && password.length < 8) problems.password = "Use at least 8 characters.";
  return problems;
}

/** An eye, struck through while the password shows. */
function Eye({ off }: { off: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-5"
    >
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
      {off && <path d="M4 4l16 16" />}
    </svg>
  );
}

const LABEL = "mb-1.5 block text-sm font-medium text-cream";

export function LoginForm() {
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [problems, setProblems] = useState<Problems>({});
  // Set at once, so a second Enter in the same moment sends nothing.
  const sending = useRef(false);

  function choose(mode: boolean) {
    if (mode === signup) return;
    setSignup(mode);
    setShown(false);
    setProblem(undefined);
    setProblems({});
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email")).trim();
    const password = String(data.get("password"));
    const found = check(email, password, signup);
    setProblems(found);
    setProblem(undefined);
    const wrong = found.email ? "email" : found.password ? "password" : undefined;
    if (wrong) {
      (form.elements.namedItem(wrong) as HTMLInputElement).focus();
      return;
    }
    sending.current = true;
    setBusy(true);
    setShown(false);
    try {
      const path = `/api/auth/${signup ? "signup" : "login"}`;
      await api(path, { method: "POST", body: { email, password } });
      // The button stays locked while the next page loads.
      fullLoad(signup ? "/profile" : "/");
    } catch (error) {
      setProblem(messageOf(error));
      setBusy(false);
      sending.current = false;
    }
  }

  const edited = (name: keyof Problems) => () =>
    setProblems((current) => ({ ...current, [name]: undefined }));

  return (
    <form
      onSubmit={submit}
      method="post"
      noValidate
      className="card w-full max-w-md space-y-3.5 sm:space-y-4 sm:!p-8"
    >
      <div>
        <h2 className="font-display text-2xl font-semibold text-cream sm:text-3xl">
          {signup ? "Create your account" : "Welcome back"}
        </h2>
        <p className="mt-1 text-sm text-muted">
          {signup ? "Sign up to start ordering." : "Log in to your Twiggy account."}
        </p>
      </div>
      <div className="flex gap-4 border-b border-line text-sm">
        {[false, true].map((mode) => (
          <button
            key={String(mode)}
            type="button"
            aria-pressed={signup === mode}
            disabled={busy}
            onClick={() => choose(mode)}
            className={`-mb-px cursor-pointer border-b-2 px-5 pb-2.5 transition-colors
              disabled:cursor-not-allowed ${
                signup === mode
                  ? "border-amber font-semibold text-cream"
                  : "border-transparent text-muted hover:text-white"
              }`}
          >
            {mode ? "Sign up" : "Log in"}
          </button>
        ))}
      </div>
      <div>
        <label htmlFor="email" className={LABEL}>
          Email address
        </label>
        <input
          id="email"
          className="field py-2.5"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          autoCapitalize="none"
          spellCheck={false}
          required
          aria-invalid={Boolean(problems.email)}
          aria-describedby={problems.email ? "email-problem" : undefined}
          onChange={edited("email")}
        />
        {problems.email && (
          <p id="email-problem" className="mt-1.5 text-xs text-coral">
            {problems.email}
          </p>
        )}
      </div>
      <div>
        <label htmlFor="password" className={LABEL}>
          Password
        </label>
        <div className="relative">
          <input
            id="password"
            className="field py-2.5 pr-12"
            name="password"
            type={shown ? "text" : "password"}
            autoComplete={signup ? "new-password" : "current-password"}
            autoCapitalize="none"
            spellCheck={false}
            minLength={signup ? 8 : 1}
            maxLength={128}
            required
            aria-invalid={Boolean(problems.password)}
            aria-describedby={
              problems.password ? "password-problem" : signup ? "password-rule" : undefined
            }
            onChange={edited("password")}
          />
          <button
            type="button"
            aria-label={shown ? "Hide password" : "Show password"}
            aria-controls="password"
            onClick={() => setShown(!shown)}
            className="absolute inset-y-1 right-1 cursor-pointer rounded-lg px-2.5 text-muted
              hover:text-white"
          >
            <Eye off={shown} />
          </button>
        </div>
        {problems.password ? (
          <p id="password-problem" className="mt-1.5 text-xs text-coral">
            {problems.password}
          </p>
        ) : (
          signup && (
            <p id="password-rule" className="mt-1.5 text-xs text-muted">
              At least 8 characters.
            </p>
          )
        )}
      </div>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      <button type="submit" className="btn-primary !rounded-lg w-full py-3 text-base" disabled={busy}>
        {busy && (
          <span
            aria-hidden
            className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
          />
        )}
        {busy
          ? signup
            ? "Creating account…"
            : "Logging in…"
          : signup
            ? "Create account"
            : "Log in"}
      </button>
      <p className="text-center text-sm text-cream">
        {signup ? "Already have an account?" : "New to Twiggy?"}{" "}
        <button
          type="button"
          disabled={busy}
          onClick={() => choose(!signup)}
          className="cursor-pointer text-amber underline underline-offset-4 hover:brightness-110
            disabled:cursor-not-allowed"
        >
          {signup ? "Log in" : "Create an account"}
        </button>
      </p>
    </form>
  );
}
