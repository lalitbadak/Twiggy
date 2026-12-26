import { OrdersList } from "@/components/orders-list";
import { requireProfile } from "@/lib/web/session";

export default async function OrdersPage() {
  await requireProfile();
  return <OrdersList />;
}
