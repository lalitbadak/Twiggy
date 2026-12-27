"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type SubmitEvent } from "react";
import { ALLERGENS } from "@/lib/commerce/allergens";
import { CITIES } from "@/lib/commerce/cities";
import type { Diet } from "@/lib/commerce/types";
import { api, messageOf } from "@/lib/web/api";
import { allergenLabel, DIET_LABELS } from "@/lib/web/format";

export interface ProfileValues {
  diet: Diet | null;
  allergens: string[];
  budget: number | null;
  city: string | null;
  address: string | null;
}

export function ProfileForm({ initial }: { initial: ProfileValues }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState<string>();

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      diet: form.get("diet"),
      allergens: form.getAll("allergens"),
      budget: Number(form.get("budget")),
      city: form.get("city"),
      address: form.get("address"),
    };
    setBusy(true);
    setSaved(false);
    setProblem(undefined);
    try {
      await api("/api/profile", { method: "PUT", body });
      setSaved(true);
      router.refresh(); // the Safety Strip is rendered from the saved profile
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} method="post" className="card grid gap-4 sm:grid-cols-2">
      <label className="block">
        <span className="label">Diet</span>
        <select className="field" name="diet" defaultValue={initial.diet ?? ""} required>
          <option value="" disabled>
            Choose one
          </option>
          {Object.entries(DIET_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="label">City</span>
        <select className="field" name="city" defaultValue={initial.city ?? ""} required>
          <option value="" disabled>
            Choose one
          </option>
          {CITIES.map((city) => (
            <option key={city}>{city}</option>
          ))}
        </select>
      </label>
      <fieldset className="sm:col-span-2">
        <legend className="label">Allergens to avoid</legend>
        <div className="flex flex-wrap gap-2">
          {ALLERGENS.map((allergen) => (
            <label
              key={allergen}
              className="flex cursor-pointer items-center gap-2 rounded-full border border-edge
                bg-raised py-1.5 pr-3.5 pl-2.5 text-sm transition hover:border-rose-300/50
                has-checked:border-rose-400/50 has-checked:bg-rose-950/60 has-checked:text-coral"
            >
              <input
                type="checkbox"
                name="allergens"
                value={allergen}
                defaultChecked={initial.allergens.includes(allergen)}
                className="tick"
              />
              {allergenLabel(allergen)}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block">
        <span className="label">Usual budget (₹)</span>
        <input
          className="field"
          name="budget"
          type="number"
          min={1}
          max={1000000}
          step={1}
          defaultValue={initial.budget ?? ""}
          required
        />
      </label>
      <label className="block sm:col-span-2">
        <span className="label">Delivery address</span>
        <textarea
          className="field"
          name="address"
          rows={2}
          maxLength={300}
          defaultValue={initial.address ?? ""}
          required
        />
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button className="btn-primary" disabled={busy}>
          Save profile
        </button>
        {saved && (
          <p className="text-sm text-amber">
            Saved.{" "}
            <Link href="/" className="underline">
              Start ordering
            </Link>
          </p>
        )}
        {problem && (
          <p role="alert" className="problem">
            {problem}
          </p>
        )}
      </div>
    </form>
  );
}
