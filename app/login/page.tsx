import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { SafetyStrip } from "@/components/safety-strip";
import { safetyText } from "@/lib/web/format";
import { currentUser } from "@/lib/web/session";

export default async function LoginPage() {
  if (await currentUser()) redirect("/");
  return (
    <>
      <SafetyStrip text={safetyText(null)} />
      <main
        className="enter-page mx-auto grid max-w-5xl content-center gap-10 px-4 py-12
          md:min-h-[calc(100dvh-1.75rem)] md:grid-cols-2 md:items-center md:gap-16"
      >
        <div>
          <p className="font-display text-2xl font-semibold">
            Twiggy<span className="text-amber">.</span>
          </p>
          <h1 className="mt-6 text-4xl leading-tight font-semibold sm:text-5xl">
            Dinner, decided in a <em className="text-amber">sentence</em>.
          </h1>
          <p className="mt-4 max-w-md text-muted">
            Tell Genie what you feel like. It keeps to your diet and allergens, and nothing is
            ordered until you say yes.
          </p>
        </div>
        <LoginForm />
      </main>
    </>
  );
}
