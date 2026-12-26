import type { City } from "./cities";

export interface Point {
  lat: number;
  lng: number;
}

/** The centre of each city's restaurants, used when a user has no coordinates (D1). */
export const DELIVERY_POINTS: Record<City, Point> = {
  Bengaluru: { lat: 12.968, lng: 77.5871 },
  Mumbai: { lat: 19.059, lng: 72.8782 },
  Delhi: { lat: 28.6225, lng: 77.2146 },
  Hyderabad: { lat: 17.3892, lng: 78.4804 },
  Chennai: { lat: 13.0689, lng: 80.2747 },
  Pune: { lat: 18.5116, lng: 73.8745 },
};

/** Straight-line speed (D2). An assumption, not a measured value. */
export const TRAVEL_SPEED_KMH = 20;

export function distanceKm(a: Point, b: Point): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const half =
    Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radians(a.lat)) *
      Math.cos(radians(b.lat)) *
      Math.sin(radians(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(half));
}

export function travelMinutes(from: Point, to: Point): number {
  return Math.ceil((distanceKm(from, to) / TRAVEL_SPEED_KMH) * 60);
}

export function deliveryPoint(profile: {
  city: City;
  lat: number | null;
  lng: number | null;
}): Point {
  if (profile.lat !== null && profile.lng !== null) return { lat: profile.lat, lng: profile.lng };
  return DELIVERY_POINTS[profile.city];
}

export interface Settings {
  /** Refuse orders outside `open_hours` (P3). Off unless ENFORCE_OPENING_HOURS=true. */
  enforceOpeningHours: boolean;
  /** SIM_SPEED: 1 is real time, 60 turns each minute into a second. */
  simSpeed: number;
}

export function readSettings(env: Record<string, string | undefined> = process.env): Settings {
  const speed = Number(env.SIM_SPEED);
  return {
    enforceOpeningHours: env.ENFORCE_OPENING_HOURS === "true",
    simSpeed: Number.isFinite(speed) && speed > 0 ? speed : 1,
  };
}

export function resolveSettings(overrides?: Partial<Settings>): Settings {
  return { ...readSettings(), ...overrides };
}

const INDIA_OFFSET_MINUTES = 330;

/** Whether `open_hours` such as "18:00-02:00" covers this moment, in India time. */
export function withinOpeningHours(openHours: string, now: Date): boolean {
  const match = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(openHours);
  if (!match) return false;
  const [, fromHour, fromMinute, toHour, toMinute] = match.map(Number);
  const from = fromHour * 60 + fromMinute;
  const to = toHour * 60 + toMinute;
  const minute =
    (now.getUTCHours() * 60 + now.getUTCMinutes() + INDIA_OFFSET_MINUTES) % (24 * 60);
  // A closing time earlier than the opening time means it runs past midnight.
  return from <= to ? minute >= from && minute < to : minute >= from || minute < to;
}

/**
 * Stage times (D6): accepted at 1 minute, preparing at 2, out for delivery when the longest
 * dish is ready, delivered after the travel time. Delivery therefore lands on the ETA.
 */
export function timeline(placedAt: Date, prepMinutes: number, travel: number, speed: number) {
  const after = (minutes: number) =>
    new Date(placedAt.getTime() + Math.round((minutes * 60_000) / speed));
  const ready = Math.max(prepMinutes, 2);
  return {
    acceptedAt: after(1),
    preparingAt: after(2),
    outForDeliveryAt: after(ready),
    deliveredAt: after(ready + travel),
  };
}
