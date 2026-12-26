import { GenieScreen } from "@/components/genie-screen";
import { requireProfile } from "@/lib/web/session";

export default async function HomePage() {
  await requireProfile();
  return <GenieScreen />;
}
