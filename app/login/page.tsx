import { Newsreader } from "next/font/google";
import Image from "next/image";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { SafetyStrip } from "@/components/safety-strip";
import { safetyText } from "@/lib/web/format";
import { currentUser } from "@/lib/web/session";
import food from "@/public/images/thali.webp";
import styles from "./login.module.css";

// Fetched at build time and served by the app itself.
const serif = Newsreader({
  subsets: ["latin"],
  style: ["normal", "italic"],
  axes: ["opsz"],
  variable: "--font-newsreader",
  display: "swap",
});

export default async function LoginPage() {
  if (await currentUser()) redirect("/");
  return (
    <div className={`${serif.variable} ${styles.page}`}>
      <SafetyStrip text={safetyText(null)} />
      <main className={styles.stage}>
        <div className={styles.panel}>
          <section className={`${styles.hero} enter`}>
            <p className={styles.brand}>
              Twiggy<span>.</span>
            </p>
            <h1 className={styles.headline}>
              Dinner, decided <em>in a sentence.</em>
            </h1>
            <p className={styles.lead}>Order with Genie. Your preferences, always respected.</p>
            <div className={styles.photo}>
              <Image
                src={food}
                alt="Paneer biryani, a dosa with sambar and coconut chutney, and dahi chaat"
                fill
                sizes="(min-width: 900px) 60vw, 100vw"
                loading="eager"
                fetchPriority="high"
                placeholder="blur"
              />
            </div>
          </section>
          <div className={styles.side}>
            <LoginForm />
          </div>
        </div>
      </main>
    </div>
  );
}
