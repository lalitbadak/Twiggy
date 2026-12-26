// One line per tool call, so the user can see what Genie did (G1).
import { rupees } from "@/lib/web/format";

const LABELS: Record<string, string> = {
  search_restaurants: "Searched restaurants",
  get_menu: "Read a menu",
  get_profile: "Read your profile",
  view_cart: "Checked your cart",
  add_to_cart: "Add to cart",
  update_cart_item: "Change quantity",
  remove_from_cart: "Remove from cart",
  clear_cart: "Clear cart",
  preview_order: "Previewed the order",
  place_order: "Placed the order",
  track_order: "Checked the order",
  cancel_order: "Cancel order",
};

/** The fields this line reads, out of whatever a tool returned. */
interface Output {
  held?: boolean;
  error?: string;
  total?: number;
  status?: string;
  total_restaurants?: number;
  restaurant?: { name: string } | null;
  no_match?: { message: string } | null;
}

function detail(name: string, output: Output): string {
  if (output.held) return "waiting for your yes";
  if (output.error) return output.error;
  if (name === "search_restaurants") {
    return output.no_match?.message ?? `${output.total_restaurants} found`;
  }
  if (name === "get_menu") return output.restaurant?.name ?? "";
  if (output.status) return `${output.status.replaceAll("_", " ").toLowerCase()}`;
  return typeof output.total === "number" ? `total ${rupees(output.total)}` : "done";
}

export function ToolTrace({ name, output }: { name: string; output?: unknown }) {
  const result = output as Output | undefined;
  return (
    <p data-testid="tool-trace" className="flex items-baseline gap-2 text-xs text-muted">
      <span
        aria-hidden
        className={`size-1.5 shrink-0 translate-y-[-1px] rounded-full ${
          result?.error ? "bg-coral" : "bg-amber"
        }`}
      />
      <span>
        {LABELS[name] ?? name} · {result ? detail(name, result) : "working…"}
      </span>
    </p>
  );
}
