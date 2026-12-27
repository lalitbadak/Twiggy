"use client";

import Link from "next/link";
import { useState } from "react";
import type { OrderView } from "@/lib/commerce/orders";
import { api, messageOf } from "@/lib/web/api";
import { rupees } from "@/lib/web/format";
import { deliberate } from "@/lib/web/press";
import { useLive } from "@/lib/web/use-live";

const STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
const words = (status: string) => status.replaceAll("_", " ").toLowerCase();

function Order({ order, onChange }: { order: OrderView; onChange: () => Promise<void> }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const reached = STAGES.indexOf(order.status as (typeof STAGES)[number]);
  const placed = new Date(order.placed_at).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  async function cancel() {
    setBusy(true);
    setProblem(undefined);
    try {
      await api(`/api/orders/${order.order_id}/cancel`, { method: "POST", body: {} });
    } catch (error) {
      setProblem(messageOf(error));
    }
    await onChange();
    setSure(false);
    setBusy(false);
  }

  const tone =
    order.status === "CANCELLED"
      ? "border-rose-500/30 bg-rose-950/50 text-coral"
      : order.status === "DELIVERED"
        ? "border-amber/60 bg-amber/15 text-amber shadow-[0_0_16px_rgb(255_102_30/0.35)]"
        : "border-amber/30 bg-amber/5 text-amber";

  return (
    <li className="card enter" data-testid="order">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold sm:text-lg">{order.restaurant.name}</h2>
        <span className="text-xs text-muted">{placed}</span>
      </div>
      <p className="mt-1 text-sm">
        {order.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")} ·{" "}
        <strong>{rupees(order.total)}</strong>
      </p>
      <p
        data-testid="order-status"
        className={`mt-3 w-fit rounded-full border px-3 py-1 text-xs font-semibold
          first-letter:uppercase ${tone}`}
      >
        {words(order.status)}
        {order.minutes_remaining > 0 && ` · about ${order.minutes_remaining} min left`}
      </p>
      {order.status !== "CANCELLED" && (
        <ol className="mt-3 grid grid-cols-5 gap-1.5" aria-label="Order progress">
          {STAGES.map((stage, i) => (
            <li key={stage}>
              <div
                className={`h-1.5 rounded-full ${
                  i <= reached
                    ? "bg-linear-to-r from-amber to-ember shadow-[0_0_8px_rgb(255_102_30/0.45)]"
                    : "bg-white/10"
                } ${i === reached && order.status !== "DELIVERED" ? "beat" : ""}`}
              />
              <span
                className={`mt-1.5 block text-[10px] first-letter:uppercase max-sm:hidden ${
                  i <= reached ? "text-cream" : "text-muted"
                }`}
              >
                {words(stage)}
              </span>
            </li>
          ))}
        </ol>
      )}
      {order.can_cancel && (
        <div className="mt-3 flex gap-2">
          {sure ? (
            <>
              <button className="btn-primary" disabled={busy} {...deliberate(() => void cancel())}>
                Yes, cancel it
              </button>
              <button className="btn-ghost" disabled={busy} onClick={() => setSure(false)}>
                Keep it
              </button>
            </>
          ) : (
            <button className="btn-ghost" onClick={() => setSure(true)}>
              Cancel order
            </button>
          )}
        </div>
      )}
      {problem && (
        <p role="alert" className="problem mt-2">
          {problem}
        </p>
      )}
    </li>
  );
}

export function OrdersList() {
  const { data, error, refresh } = useLive<{ orders: OrderView[] }>("/api/orders?limit=20");
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold sm:text-3xl">Your orders</h1>
      {error && (
        <p role="alert" className="problem">
          {error}
        </p>
      )}
      {!data && !error && <p className="text-sm text-muted">Loading…</p>}
      {data?.orders.length === 0 && (
        <p className="card text-sm text-muted">
          No orders yet.{" "}
          <Link href="/" className="text-amber underline">
            Ask Genie
          </Link>
        </p>
      )}
      <ul className="space-y-4">
        {data?.orders.map((order) => (
          <Order key={order.order_id} order={order} onChange={refresh} />
        ))}
      </ul>
    </div>
  );
}
