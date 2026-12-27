"use client";

import { useRef, useState, type SubmitEvent } from "react";
import styles from "@/app/login/login.module.css";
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

export function LoginForm() {
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [problems, setProblems] = useState<Problems>({});
  /** "Forgot password?" was asked for. There is no reset yet, and it says so. */
  const [forgot, setForgot] = useState(false);
  // Set at once, so a second Enter in the same moment sends nothing.
  const sending = useRef(false);

  function choose(mode: boolean) {
    if (mode === signup) return;
    setSignup(mode);
    setShown(false);
    setProblem(undefined);
    setProblems({});
    setForgot(false);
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
    <form onSubmit={submit} method="post" noValidate className={`${styles.card} enter`}>
      <h2 className={styles.title}>{signup ? "Create your account" : "Welcome back"}</h2>
      <p className={styles.subtitle}>
        {signup ? "Sign up to start ordering." : "Log in to your Twiggy account."}
      </p>
      <div className={styles.tabs}>
        {[false, true].map((mode) => (
          <button
            key={String(mode)}
            type="button"
            aria-pressed={signup === mode}
            disabled={busy}
            onClick={() => choose(mode)}
            className={styles.tab}
          >
            {mode ? "Sign up" : "Log in"}
          </button>
        ))}
      </div>
      <div className={styles.field}>
        <label htmlFor="email" className={styles.label}>
          Email address
        </label>
        <input
          id="email"
          className={styles.input}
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
          <p id="email-problem" className={styles.error}>
            {problems.email}
          </p>
        )}
      </div>
      <div className={styles.field}>
        <label htmlFor="password" className={styles.label}>
          Password
        </label>
        <div className={styles.control}>
          <input
            id="password"
            className={`${styles.input} ${styles.password}`}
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
            className={styles.eye}
          >
            <Eye off={shown} />
          </button>
        </div>
      </div>
      <div className={styles.row}>
        {problems.password ? (
          <p id="password-problem" className={styles.rowError}>
            {problems.password}
          </p>
        ) : (
          signup && (
            <p id="password-rule" className={styles.rule}>
              At least 8 characters.
            </p>
          )
        )}
        {!signup && (
          <button
            type="button"
            aria-expanded={forgot}
            onClick={() => setForgot(!forgot)}
            className={`${styles.link} ${styles.forgot}`}
          >
            Forgot password?
          </button>
        )}
      </div>
      {forgot && (
        <p role="status" className={styles.note}>
          Password reset isn&apos;t available yet. You can sign up with a different email.
        </p>
      )}
      {problem && (
        <p role="alert" className={styles.problem}>
          {problem}
        </p>
      )}
      <button type="submit" className={styles.submit} disabled={busy}>
        {busy && <span aria-hidden className={styles.spinner} />}
        {busy
          ? signup
            ? "Creating account…"
            : "Logging in…"
          : signup
            ? "Create account"
            : "Log in"}
      </button>
      <p className={styles.footer}>
        {signup ? "Already have an account?" : "New to Twiggy?"}{" "}
        <button type="button" disabled={busy} onClick={() => choose(!signup)} className={styles.link}>
          {signup ? "Log in" : "Create an account"}
        </button>
      </p>
    </form>
  );
}
