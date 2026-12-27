"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { CartView } from "@/lib/commerce/cart";
import type { DishView, MenuData } from "@/lib/commerce/search";
import { api, ApiError, messageOf } from "@/lib/web/api";
import { allergenLabel, cartProblem, rupees, type CartProblem } from "@/lib/web/format";
import { useLive } from "@/lib/web/use-live";
import { CartPanel } from "./cart-panel";

const VEG_LABELS = { veg: "Veg", egg: "Egg", nonveg: "Non-veg" };

function facts(dish: DishView) {
  return (
    <p className="mt-0.5 flex flex-wrap gap-1.5">
      <span
        className={`tag ${
          dish.veg_type === "veg"
            ? "!border-amber/40 !text-amber"
            : "!border-rose-500/40 !text-coral"
        }`}
      >
        {VEG_LABELS[dish.veg_type]}
      </span>
      {dish.jain_friendly && <span className="tag">Jain friendly</span>}
      {dish.spice_level >= 3 && <span className="tag">Spicy {dish.spice_level}/5</span>}
      {dish.allergens.length > 0 && (
        <span className="tag">Has {dish.allergens.map(allergenLabel).join(", ")}</span>
      )}
      <span className="tag !border-amber/40 !bg-amber/10 !text-amber">Dish {dish.rating} ★</span>
    </p>
  );
}

export function RestaurantMenu({ id }: { id: string }) {
  const menu = useLive<MenuData>(`/api/restaurants/${encodeURIComponent(id)}/menu`, {
    poll: false,
  });
  const cart = useLive<CartView>("/api/cart");
  const [adding, setAdding] = useState(false);
  const [kept, setProblem] = useState<CartProblem>();
  /** Set when the cart holds another restaurant's dishes. */
  const [swap, setSwap] = useState<DishView>();

  const problem = cartProblem(kept, cart.data?.version, adding);
  if (problem !== kept) setProblem(problem);

  // What this order avoids decides what the menu offers, so a change to it reloads the menu.
  const avoided = cart.data?.order_allergens?.join() ?? "";
  const shownFor = useRef("");
  const reload = menu.refresh;
  useEffect(() => {
    if (shownFor.current === avoided) return;
    shownFor.current = avoided;
    void reload();
  }, [avoided, reload]);

  async function add(dish: DishView, replaceCart = false) {
    setAdding(true);
    setProblem(undefined);
    setSwap(undefined);
    try {
      // One request, so a refused dish leaves the old cart where it was.
      const body = { dish_id: dish.dish_id, replace_cart: replaceCart };
      await api("/api/cart/items", { method: "POST", body });
    } catch (error) {
      if (error instanceof ApiError && error.code === "DIFFERENT_RESTAURANT") setSwap(dish);
      setProblem({ text: messageOf(error) });
    } finally {
      await cart.refresh();
      setAdding(false);
    }
  }

  if (menu.error) {
    return (
      <p role="alert" className="problem">
        {menu.error}
      </p>
    );
  }
  if (!menu.data) return <p className="text-sm text-muted">Loading the menu…</p>;
  const { restaurant, items, blocked, unchecked_allergens } = menu.data;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="space-y-4">
        <header>
          <Link href="/restaurants" className="text-xs text-muted hover:text-amber">
            ← All restaurants
          </Link>
          <h1 className="mt-1 text-2xl font-semibold sm:text-3xl">{restaurant.name}</h1>
          <p className="text-sm text-muted">
            {restaurant.cuisine} · {restaurant.city} · Restaurant {restaurant.rating} ★ · open{" "}
            {restaurant.open_hours}
          </p>
        </header>
        {restaurant.unavailable.map((block) => (
          <p key={block.code} className="problem">
            {block.reason}
          </p>
        ))}
        {unchecked_allergens.length > 0 && (
          <p className="problem">
            No allergen data on: {unchecked_allergens.map(allergenLabel).join(", ")}.
          </p>
        )}
        {problem && (
          <div role="alert" className="problem">
            {problem.text}
            {swap && (
              <button className="btn-primary mt-2 block" onClick={() => void add(swap, true)}>
                Clear cart and add {swap.name}
              </button>
            )}
          </div>
        )}

        <ul className="card divide-y divide-line !py-1" data-testid="menu">
          {items.map((dish) => (
            <li key={dish.dish_id} className="flex items-center justify-between gap-3 py-3.5">
              <div className="min-w-0">
                <p className="font-medium text-white">{dish.name}</p>
                {facts(dish)}
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <span className="text-sm tabular-nums">{rupees(dish.price)}</span>
                <button
                  className="btn-ghost"
                  disabled={adding || !restaurant.orderable}
                  aria-label={`Add ${dish.name}`}
                  onClick={() => void add(dish)}
                >
                  Add
                </button>
              </div>
            </li>
          ))}
          {items.length === 0 && (
            <li className="py-3 text-sm text-muted">Nothing here suits your profile.</li>
          )}
        </ul>

        {blocked.length > 0 && (
          <details className="card" data-testid="blocked">
            <summary className="cursor-pointer text-sm text-muted">
              {blocked.length} {blocked.length === 1 ? "dish" : "dishes"} hidden for your diet
              and allergens
            </summary>
            <ul className="mt-3 divide-y divide-line">
              {blocked.map((dish) => (
                <li key={dish.dish_id} className="flex justify-between gap-3 py-2 text-sm">
                  <div>
                    <p className="text-muted">{dish.name}</p>
                    <p className="text-xs text-coral">
                      {dish.reasons.map((block) => block.reason).join(" ")}
                    </p>
                  </div>
                  <span className="text-muted tabular-nums">{rupees(dish.price)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
      <aside className="lg:sticky lg:top-[calc(var(--header)+1.5rem)] lg:self-start">
        <CartPanel cart={cart} />
      </aside>
    </div>
  );
}
