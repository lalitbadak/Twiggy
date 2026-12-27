import Image from "next/image";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { SafetyStrip } from "@/components/safety-strip";
import { safetyText } from "@/lib/web/format";
import { currentUser } from "@/lib/web/session";
// "Dosa with Chutney and Sambhar" by Pravega, Wikimedia Commons, CC0. Cropped.
import thali from "@/public/images/thali.webp";

export default async function LoginPage() {
  if (await currentUser()) redirect("/");
  return (
    <div className="flex min-h-dvh flex-col">
      <SafetyStrip text={safetyText(null)} />
      <main className="flex flex-1 flex-col md:grid md:grid-cols-2 lg:grid-cols-[11fr_9fr]">
        <section className="relative isolate overflow-hidden px-4 py-5 md:px-10 md:py-10 lg:px-14">
          {/* A band behind the words on a phone. On a wide screen it sits at the foot of the column in
              its own shape, so a tall column doesn't blow it up. */}
          <div className="absolute inset-0 -z-10 md:top-auto md:aspect-4/3 md:max-h-[62%]">
            <Image
              src={thali}
              alt="A crisp dosa with coconut chutney and sambar on a dark stone table"
              fill
              sizes="(min-width: 768px) 55vw, 100vw"
              loading="eager"
              fetchPriority="high"
              placeholder="blur"
              className="object-cover brightness-90"
            />
            <div
              aria-hidden
              className="absolute inset-0 bg-char/75 md:bg-transparent
                md:bg-[radial-gradient(ellipse_at_center,transparent_40%,var(--color-char)_100%)]"
            />
            <div
              aria-hidden
              className="absolute inset-x-0 top-0 hidden h-1/4 bg-linear-to-b from-char
                to-transparent md:block"
            />
            <div
              aria-hidden
              className="absolute inset-y-0 right-0 hidden w-1/4 bg-linear-to-l from-char
                to-transparent md:block"
            />
          </div>
          <div className="enter">
            <p className="font-display text-xl font-semibold text-cream md:text-2xl">
              Twiggy<span className="text-amber">.</span>
            </p>
            <h1 className="mt-2 text-2xl leading-tight font-semibold text-cream md:mt-10 md:text-4xl lg:text-5xl">
              Dinner, decided <em className="whitespace-nowrap text-amber">in a sentence.</em>
            </h1>
            <p className="mt-2 max-w-md text-sm text-cream/85 md:mt-4 md:text-base">
              Order with Genie. Your preferences, always respected.
            </p>
          </div>
        </section>
        <div className="enter flex items-start justify-center p-3 sm:p-6 md:items-center md:p-10">
          <LoginForm />
        </div>
      </main>
    </div>
  );
}
