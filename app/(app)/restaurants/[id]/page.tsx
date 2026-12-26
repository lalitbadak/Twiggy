import { RestaurantMenu } from "@/components/restaurant-menu";
import { requireProfile } from "@/lib/web/session";

export default async function RestaurantPage({ params }: PageProps<"/restaurants/[id]">) {
  await requireProfile();
  const { id } = await params;
  return <RestaurantMenu key={id} id={id} />;
}
