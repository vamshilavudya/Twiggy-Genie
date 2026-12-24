export type User = { id: string; diet: "veg" | "jain" | "eggetarian" | "nonveg"; allergens: string[]; city: string; lat: number; lng: number; budget: number };

// The single place that decides whether a user may order a dish.
export function violation(user: User, dish: { veg_type: string; jain_friendly: boolean; allergens: string[] }) {
  const hit = dish.allergens.filter((a) => user.allergens.includes(a));
  if (hit.length) return `contains your allergen: ${hit.join(", ")}`;
  const ok = {
    veg: dish.veg_type === "veg",
    jain: dish.veg_type === "veg" && dish.jain_friendly,
    eggetarian: dish.veg_type !== "nonveg",
    nonveg: true,
  }[user.diet];
  return ok ? null : `not allowed on a ${user.diet} diet`;
}

export function isOpen(r: { is_open: boolean; open_hours: string }, now = new Date()) {
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  const [from, to] = r.open_hours.split("-");
  const within = from < to ? time >= from && time < to : time >= from || time < to; // wraps midnight
  return r.is_open && within;
}

// Straight-line distance at an assumed 20 km/h.
export function travelMinutes(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return Math.ceil(((12742 * Math.asin(Math.sqrt(h))) / 20) * 60);
}
