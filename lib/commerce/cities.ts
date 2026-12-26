export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;

export type City = (typeof CITIES)[number];

const NAMES = new Map<string, City>([
  ...CITIES.map((city) => [city.toLowerCase(), city] as const),
  ["bangalore", "Bengaluru"],
  ["bombay", "Mumbai"],
]);

/** The dataset's spelling of a city, or null if we don't serve it. */
export function canonicalCity(value: string): City | null {
  return NAMES.get(value.trim().toLowerCase()) ?? null;
}
