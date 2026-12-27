"use client";

import Link from "next/link";
import { useState, type SubmitEvent } from "react";
import type { SearchData } from "@/lib/commerce/search";
import type { Diet } from "@/lib/commerce/types";
import { rupees } from "@/lib/web/format";
import { useLive } from "@/lib/web/use-live";

const FIRST = "/api/restaurants?limit=20";

/** A filled-in form as the search API's query string. */
function searchPath(form: FormData): string {
  const query = new URLSearchParams({ limit: "20" });
  for (const [name, value] of form) {
    if (typeof value === "string" && value.trim()) query.set(name, value.trim());
  }
  return `/api/restaurants?${query}`;
}

function Choice({ name, label, options }: { name: string; label: string; options: string[][] }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <select className="field" name={name}>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

function Results({ path }: { path: string }) {
  const { data, error } = useLive<SearchData>(path, { poll: false });
  if (error) {
    return (
      <p role="alert" className="problem">
        {error}
      </p>
    );
  }
  if (!data) return <p className="text-sm text-muted">Searching…</p>;
  if (data.no_match) return <p className="card text-sm">{data.no_match.message}</p>;
  return (
    <ul className="grid gap-4 md:grid-cols-2">
      {data.restaurants.map((place) => (
        <li key={place.restaurant_id} className="enter">
          <Link
            href={`/restaurants/${place.restaurant_id}`}
            className="card lift group block h-full transition duration-200 hover:-translate-y-0.5
              hover:border-amber/60 hover:shadow-[0_14px_40px_rgb(255_98_31/0.14)]"
          >
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-base font-semibold sm:text-lg">{place.name}</h2>
              <div className="flex shrink-0 items-center gap-1.5">
                <span
                  className="rounded-full border border-amber/40 bg-amber/10 px-2 py-0.5 text-xs
                    font-medium text-amber"
                >
                  Restaurant {place.rating} ★
                </span>
                <svg
                  aria-hidden
                  viewBox="0 0 24 24"
                  className="size-4 text-muted transition group-hover:translate-x-0.5
                    group-hover:text-amber"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m9 5 7 7-7 7" />
                </svg>
              </div>
            </div>
            <p className="text-xs text-muted">
              {place.cuisine} · about {place.eta_minutes} min · {"₹".repeat(place.price_band)}
            </p>
            {!place.orderable && (
              <p className="mt-1 text-xs text-coral">{place.unavailable[0]?.reason}</p>
            )}
            <ul className="mt-3 divide-y divide-line border-t border-line text-sm">
              {place.dishes.slice(0, 3).map((dish) => (
                <li key={dish.dish_id} className="flex justify-between gap-3 py-1.5">
                  <span className="truncate">{dish.name}</span>
                  <span className="text-muted tabular-nums">{rupees(dish.price)}</span>
                </li>
              ))}
            </ul>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function RestaurantSearch({ city, diet }: { city: string; diet: Diet }) {
  const [path, setPath] = useState(FIRST);

  function search(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setPath(searchPath(new FormData(event.currentTarget)));
  }

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold sm:text-3xl">Restaurants in {city}</h1>
      <form
        onSubmit={search}
        className="card grid grid-cols-2 items-end gap-3 !p-4 lg:grid-cols-4"
      >
        <label className="block">
          <span className="label">Dish or restaurant</span>
          <input className="field" name="query" maxLength={80} placeholder="dosa" />
        </label>
        <label className="block">
          <span className="label">Cuisine</span>
          <input className="field" name="cuisine" maxLength={40} placeholder="South Indian" />
        </label>
        <label className="block">
          <span className="label">Max price per dish (₹)</span>
          <input className="field" name="max_price" type="number" min={1} step={1} />
        </label>
        <Choice
          name="min_rating"
          label="Rating"
          options={[["", "Any"], ["3.5", "3.5 and up"], ["4", "4 and up"], ["4.5", "4.5 and up"]]}
        />
        <Choice
          name="max_eta_minutes"
          label="Arrives within"
          options={[["", "Any time"], ["30", "30 minutes"], ["45", "45 minutes"], ["60", "60 minutes"]]}
        />
        <Choice
          name="min_spice"
          label="Spice"
          options={[["", "Any"], ["3", "Spicy only"]]}
        />
        <Choice
          name="sort"
          label="Sort by"
          options={[["rating", "Rating"], ["eta", "Delivery time"], ["price", "Price"]]}
        />
        <div className="flex flex-col justify-end gap-2 text-sm">
          {(diet === "nonveg" || diet === "eggetarian") && (
            <label className="flex items-center gap-2">
              <input type="checkbox" name="diet" value="veg" className="accent-amber" /> Veg only
            </label>
          )}
          <label className="flex items-center gap-2">
            <input type="checkbox" name="include_closed" value="true" className="accent-amber" />{" "}
            Show closed
          </label>
          <button className="btn-primary">Search</button>
        </div>
      </form>
      <Results key={path} path={path} />
    </div>
  );
}
