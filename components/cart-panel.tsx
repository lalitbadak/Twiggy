"use client";

// The cart, its preview and the Confirm button. Confirm is the user's own click, so it places
// the order through the REST API. Genie never places one by itself.
import Link from "next/link";
import { useEffect, useState } from "react";
import type { CartView } from "@/lib/commerce/cart";
import type { ConfirmationStatus, OrderView, PreviewData } from "@/lib/commerce/orders";
import { api, messageOf } from "@/lib/web/api";
import {
  allergenLabel,
  cartProblem,
  previewState,
  rupees,
  type CartProblem,
} from "@/lib/web/format";
import { deliberate } from "@/lib/web/press";
import { useClock, type Live } from "@/lib/web/use-live";

interface Props {
  cart: Live<CartView>;
  /** A preview Genie made, shown unless this panel made a newer one. */
  suggested?: PreviewData;
  onChange?: () => void;
}

export function CartPanel({ cart, suggested, onChange }: Props) {
  const [own, setOwn] = useState<PreviewData>();
  const [placed, setPlaced] = useState<OrderView>();
  /** A preview whose Confirm was sent. Placed or refused, it can't be used again. */
  const [spent, setSpent] = useState<string>();
  const [largeAsked, setLargeAsked] = useState<string>();
  /** The last preview the server answered for, and the last one it called dead. */
  const [checked, setChecked] = useState<string>();
  const [dead, setDead] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [kept, setProblem] = useState<CartProblem>();
  const view = cart.data;

  const problem = cartProblem(kept, view?.version, busy);
  if (problem !== kept) setProblem(problem);

  // A confirmation lasts 10 minutes, so the later expiry is the newer preview.
  const latest = [own, suggested]
    .filter((preview) => preview !== undefined)
    .sort((a, b) => a.expires_at.localeCompare(b.expires_at))
    .at(-1);
  const preview = latest?.confirmation_id === spent ? undefined : latest;

  // The clock only has to move when a preview runs out.
  const clock = useClock(preview?.expires_at);
  const state = preview && view ? previewState(preview, view, clock, dead) : undefined;
  const current = state === "current";
  const unavailable = view?.items.length ? (view.restaurant?.unavailable ?? []) : [];

  // A later preview attempt, here, in chat or over MCP, voids this one without changing the
  // cart, so only the server knows. It is asked again each time the cart is fetched.
  const shownId = preview?.confirmation_id;
  useEffect(() => {
    if (!shownId || busy) return;
    api<ConfirmationStatus>(
      `/api/orders/preview?confirmation_id=${encodeURIComponent(shownId)}`,
    ).then(
      (status) => {
        setChecked(status.confirmation_id);
        if (!status.live) setDead(status.confirmation_id);
      },
      // No answer: leave the button usable. Placing the order checks everything again.
      () => setChecked(shownId),
    );
  }, [shownId, view, busy]);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setProblem(undefined);
    try {
      await work();
    } catch (error) {
      setProblem({ text: messageOf(error) });
    } finally {
      await cart.refresh();
      onChange?.();
      setBusy(false);
    }
  }

  const setQuantity = (dishId: string, quantity: number) =>
    run(() =>
      quantity === 0
        ? api(`/api/cart/items/${dishId}`, { method: "DELETE" })
        : api(`/api/cart/items/${dishId}`, { method: "PATCH", body: { quantity } }),
    );

  const makePreview = () =>
    run(async () => {
      setPlaced(undefined);
      setOwn(await api<PreviewData>("/api/orders/preview", { method: "POST", body: {} }));
    });

  function confirm(shown: PreviewData) {
    const large = shown.requires_large_order_confirmation;
    if (large && largeAsked !== shown.confirmation_id) {
      setLargeAsked(shown.confirmation_id);
      return;
    }
    void run(async () => {
      const body = { confirmation_id: shown.confirmation_id, confirm_large_order: large };
      try {
        setPlaced(await api<OrderView>("/api/orders", { method: "POST", body }));
      } finally {
        setSpent(shown.confirmation_id);
      }
    });
  }

  return (
    <section
      className="card enter relative overflow-hidden before:absolute before:inset-x-0 before:top-0
        before:h-0.5 before:bg-linear-to-r before:from-transparent before:via-amber
        before:to-transparent"
      data-testid="cart"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">Your cart</h2>
        {view?.restaurant && (
          <span className="truncate text-xs text-muted">{view.restaurant.name}</span>
        )}
      </div>

      {!view && !cart.error && <p className="mt-3 text-sm text-muted">Loading your cart…</p>}
      {view?.items.length === 0 && <p className="mt-3 text-sm text-muted">Nothing here yet.</p>}
      {view?.order_allergens && (
        <p className="problem mt-3 !text-xs" data-testid="order-allergens">
          For this order only, also avoiding {view.order_allergens.map(allergenLabel).join(", ")}.
        </p>
      )}
      {unavailable.map((block) => (
        <p key={block.code} className="mt-2 text-xs text-coral">
          {block.reason}
        </p>
      ))}

      <ul className="mt-3 divide-y divide-line">
        {view?.items.map((line) => (
          <li key={line.dish_id} className="py-3">
            <div className="flex items-start justify-between gap-3">
              <span className="text-sm font-medium text-white">{line.name}</span>
              <span className="text-sm tabular-nums">{rupees(line.line_total)}</span>
            </div>
            <div className="mt-2 flex items-center gap-2 text-xs text-muted">
              <button
                className="btn-ghost size-7 !p-0"
                disabled={busy}
                aria-label={`One less ${line.name}`}
                onClick={() => setQuantity(line.dish_id, line.quantity - 1)}
              >
                −
              </button>
              <span className="w-5 text-center text-cream tabular-nums">{line.quantity}</span>
              <button
                className="btn-ghost size-7 !p-0"
                disabled={busy}
                aria-label={`One more ${line.name}`}
                onClick={() => setQuantity(line.dish_id, line.quantity + 1)}
              >
                +
              </button>
              <button
                className="ml-auto cursor-pointer hover:text-coral"
                disabled={busy}
                onClick={() => setQuantity(line.dish_id, 0)}
              >
                Remove
              </button>
            </div>
            {line.blocked.map((block) => (
              <p key={block.code} className="mt-1 text-xs text-coral">
                {block.reason}
              </p>
            ))}
          </li>
        ))}
      </ul>

      {view && view.items.length > 0 && (
        <>
          <div className="mt-3 flex justify-between border-t border-line pt-3 font-semibold text-white">
            <span>Total</span>
            <span className="tabular-nums" data-testid="cart-total">
              {rupees(view.total)}
            </span>
          </div>
          {view.eta_minutes !== null && (
            <p className="text-xs text-muted">About {view.eta_minutes} minutes</p>
          )}
          {view.unchecked_allergens.length > 0 && (
            <p className="mt-2 text-xs text-coral">
              No allergen data on: {view.unchecked_allergens.map(allergenLabel).join(", ")}.
            </p>
          )}
        </>
      )}

      {preview && current && (
        <div
          className="pop mt-4 rounded-2xl border border-amber/40 bg-amber/10 p-4"
          data-testid="preview"
        >
          <h3 className="font-semibold text-amber">Order preview</h3>
          <p className="mt-1 text-xs text-muted">{preview.restaurant.name}</p>
          <ul className="mt-2 text-sm">
            {preview.items.map((item) => (
              <li key={item.dish_id} className="flex justify-between gap-3">
                <span>
                  {item.quantity} × {item.name}
                </span>
                <span className="tabular-nums">{rupees(item.line_total)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm">
            <strong>{rupees(preview.total)}</strong> · about {preview.eta_minutes} minutes ·{" "}
            {preview.delivery_address ?? "your city's default delivery point"}
          </p>
          {preview.warnings
            // The engine's large-order warning is written for assistants.
            .filter((warning) => !warning.includes("confirm_large_order"))
            .map((warning) => (
              <p key={warning} className="mt-1 text-xs text-coral">
                {warning}
              </p>
            ))}
          {largeAsked === preview.confirmation_id && (
            <p className="mt-2 text-sm text-coral">
              This is above ₹2,000. Press once more to place it.
            </p>
          )}
          <button
            className="btn-primary mt-3 w-full"
            disabled={busy || checked !== preview.confirmation_id}
            {...deliberate(() => confirm(preview))}
          >
            {largeAsked === preview.confirmation_id ? "Yes, place " : "Confirm order · "}
            {rupees(preview.total)}
          </button>
        </div>
      )}

      {view && view.items.length > 0 && !current && (
        <>
          {(state === "changed" || state === "expired" || state === "replaced") && (
            <p className="mt-3 text-xs text-coral">
              {state === "expired"
                ? "That preview expired."
                : state === "replaced"
                  ? "That preview is no longer valid."
                  : "Your cart or profile changed."}{" "}
              Preview it again.
            </p>
          )}
          <button
            className="btn-primary mt-3 w-full"
            disabled={busy || unavailable.length > 0}
            onClick={makePreview}
          >
            Preview order
          </button>
          <button
            className="mt-2 w-full cursor-pointer text-xs text-muted hover:text-coral"
            disabled={busy}
            onClick={() => run(() => api("/api/cart", { method: "DELETE" }))}
          >
            Clear cart
          </button>
        </>
      )}

      {placed && (
        <p className="pop mt-3 rounded-xl border border-amber/40 bg-amber/10 px-3 py-2 text-sm">
          Order placed: {rupees(placed.total)}, about {placed.eta_minutes} minutes.{" "}
          <Link href="/orders" className="text-amber underline">
            Track it
          </Link>
        </p>
      )}
      {(problem?.text ?? cart.error) && (
        <p role="alert" className="problem mt-3">
          {problem?.text ?? cart.error}
        </p>
      )}
    </section>
  );
}
