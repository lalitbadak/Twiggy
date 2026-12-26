import { RestaurantSearch } from "@/components/restaurant-search";
import { requireProfile } from "@/lib/web/session";

export default async function RestaurantsPage() {
  const { city, diet } = await requireProfile();
  return <RestaurantSearch city={city!} diet={diet!} />;
}
