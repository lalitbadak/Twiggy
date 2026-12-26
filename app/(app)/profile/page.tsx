import { LogoutButton, McpAccess } from "@/components/account";
import { ProfileForm } from "@/components/profile-form";
import { requireUser } from "@/lib/web/session";

export default async function ProfilePage() {
  const { email, diet, allergens, budget, city, address } = await requireUser();
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Your profile</h1>
          <p className="text-sm text-muted">{email}</p>
        </div>
        <LogoutButton />
      </header>
      <ProfileForm initial={{ diet, allergens, budget, city, address }} />
      <McpAccess />
    </div>
  );
}
