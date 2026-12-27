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
  preview_order: "Order preview",
  place_order: "Place order",
  track_order: "Checked the order",
  cancel_order: "Cancel order",
};

/** The fields this line reads, out of whatever a tool returned. */
interface Output {
  held?: boolean;
  staged?: boolean;
  error?: string;
  total?: number;
  status?: string;
  total_restaurants?: number;
  restaurant?: { name: string } | null;
  no_match?: { message: string } | null;
}

function detail(name: string, output: Output): string {
  if (output.held) return "waiting for your yes";
  if (output.staged) return "waiting for the replacement";
  if (output.error) return output.error;
  if (name === "search_restaurants") {
    return output.no_match?.message ?? `${output.total_restaurants} found`;
  }
  if (name === "get_menu") return output.restaurant?.name ?? "";
  if (output.status) return `${output.status.replaceAll("_", " ").toLowerCase()}`;
  return typeof output.total === "number" ? `total ${rupees(output.total)}` : "done";
}

/** One call in words. `ended` says why there will be no output, when there won't be one. */
export function traceLine(name: string, output: unknown, ended?: string) {
  const result = output as Output | undefined;
  return {
    text: `${LABELS[name] ?? name} · ${result ? detail(name, result) : (ended ?? "working…")}`,
    failed: Boolean(result?.error || (!result && ended)),
  };
}

/** `times` counts the calls in one reply that read the same, which share this line. */
export function ToolTrace(props: { text: string; failed: boolean; times: number }) {
  const { text, failed, times } = props;
  return (
    <p data-testid="tool-trace" className="flex items-baseline gap-2 text-xs text-muted">
      <span
        aria-hidden
        className={`size-1.5 shrink-0 translate-y-[-1px] rounded-full ${
          failed ? "bg-coral" : "bg-amber shadow-[0_0_6px_var(--color-amber)]"
        }`}
      />
      <span>
        {text}
        {times > 1 && ` (×${times})`}
      </span>
    </p>
  );
}
