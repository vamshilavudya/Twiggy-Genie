import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Query } from "./db.ts";
import { isOpen, travelMinutes, violation, type User } from "./guard.ts";

export class Refusal extends Error {
  status: number;
  constructor(message: string, status = 422) { super(message); this.status = status; }
}

export const Search = z.object({
  query: z.string().optional(), cuisine: z.string().optional(),
  veg: z.enum(["true", "false"]).or(z.boolean()).transform((v) => String(v) === "true").optional(),
  maxPrice: z.coerce.number().positive().optional(), minRating: z.coerce.number().optional(),
  minSpice: z.coerce.number().optional(), maxEtaMinutes: z.coerce.number().positive().optional(),
});
export const Item = z.object({ dishId: z.string(), quantity: z.number().int().min(0).max(50) });

// Restaurant descriptions are untrusted text and are never selected.
const DISHES = `SELECT d.*, r.name AS restaurant, r.city, r.cuisine, r.lat, r.lng, r.is_open, r.open_hours,
  r.rating AS restaurant_rating FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id`;
const view = (u: User, d: any) => ({
  dishId: d.id, name: d.name, price: d.price, vegType: d.veg_type, spice: d.spice_level,
  allergens: d.allergens, rating: d.rating, etaMinutes: d.prep_minutes + travelMinutes(d, u),
});

export async function search(q: Query, u: User, f: z.infer<typeof Search>, now = new Date()) {
  const rows = await q(`${DISHES} WHERE r.city = $1 ORDER BY r.rating DESC, d.rating DESC, d.id`, [u.city]);
  const found = new Map<string, any>();
  for (const d of rows) {
    const dish = view(u, d);
    if (!isOpen(d, now) || violation(u, d)) continue;
    // Every word must appear, so "chicken biryani" also finds "Chicken Dum Biryani".
    const words = f.query?.toLowerCase().split(/\s+/).map((w) => w.replace(/s$/, "")) ?? [];
    if (!words.every((w) => d.name.toLowerCase().includes(w))) continue;
    if (f.cuisine && d.cuisine.toLowerCase() !== f.cuisine.toLowerCase()) continue;
    if (f.veg && d.veg_type !== "veg") continue;
    if (f.maxPrice && d.price > f.maxPrice) continue;
    if (f.minRating && d.restaurant_rating < f.minRating) continue;
    if (f.minSpice && d.spice_level < f.minSpice) continue;
    if (f.maxEtaMinutes && dish.etaMinutes > f.maxEtaMinutes) continue;
    const r = found.get(d.restaurant_id) ?? { restaurantId: d.restaurant_id, name: d.restaurant, cuisine: d.cuisine, rating: d.restaurant_rating, dishes: [] };
    if (r.dishes.length < 5) r.dishes.push(dish);
    found.set(d.restaurant_id, r);
  }
  return [...found.values()].slice(0, 10);
}

export async function menu(q: Query, u: User, restaurantId: string, now = new Date()) {
  const rows = await q(`${DISHES} WHERE r.id = $1 ORDER BY d.id`, [restaurantId]);
  if (!rows.length) throw new Refusal("No such restaurant", 404);
  return { restaurantId, name: rows[0].restaurant, open: isOpen(rows[0], now), deliversToYou: rows[0].city === u.city,
    dishes: rows.filter((d) => !violation(u, d)).map((d) => view(u, d)) };
}

const cartRows = (q: Query, u: User) =>
  q(`SELECT x.*, c.quantity FROM cart_items c JOIN (${DISHES}) x ON x.id = c.dish_id WHERE c.user_id = $1 ORDER BY x.id`, [u.id]);

function summary(u: User, rows: any[]) {
  const items = rows.map((d) => ({ ...view(u, d), quantity: d.quantity }));
  const total = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  return { restaurantId: rows[0]?.restaurant_id ?? null, restaurant: rows[0]?.restaurant ?? null, items, total,
    overBudget: total > u.budget, needsHighValueConfirmation: total > 2000,
    etaMinutes: Math.max(0, ...items.map((i) => i.etaMinutes)) };
}
export const viewCart = async (q: Query, u: User) => summary(u, await cartRows(q, u));

function assertOrderable(u: User, d: any, now: Date) {
  if (d.city !== u.city) throw new Refusal("That restaurant does not deliver to your city");
  if (!isOpen(d, now)) throw new Refusal(`${d.restaurant} is closed`);
  const why = violation(u, d);
  if (why) throw new Refusal(`${d.name} ${why}`);
}

// Sets the quantity of a dish (0 removes it), so "make it two" is safe to repeat.
export async function setItem(q: Query, u: User, { dishId, quantity }: z.infer<typeof Item>, now = new Date()) {
  if (quantity === 0) await q(`DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2`, [u.id, dishId]);
  else {
    const [dish] = await q(`${DISHES} WHERE d.id = $1`, [dishId]);
    if (!dish) throw new Refusal("No such dish", 404);
    assertOrderable(u, dish, now);
    const cart = await cartRows(q, u);
    if (cart.some((c) => c.restaurant_id !== dish.restaurant_id)) throw new Refusal("Your cart has items from another restaurant. Remove them first.");
    await q(`INSERT INTO cart_items VALUES ($1,$2,$3) ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = $3`, [u.id, dishId, quantity]);
  }
  return viewCart(q, u);
}

const hash = (rows: any[]) => createHash("sha256").update(JSON.stringify(rows.map((r) => [r.id, r.quantity, r.price]))).digest("hex");

async function checkedCart(q: Query, u: User, now: Date) {
  const rows = await cartRows(q, u);
  if (!rows.length) throw new Refusal("Your cart is empty");
  rows.forEach((d) => assertOrderable(u, d, now));
  return rows;
}

export async function preview(q: Query, u: User, now = new Date()) {
  const rows = await checkedCart(q, u, now);
  const confirmationId = randomUUID();
  await q(`INSERT INTO confirmations (id, user_id, cart_hash, expires_at) VALUES ($1,$2,$3, now() + interval '5 minutes')`, [confirmationId, u.id, hash(rows)]);
  return { confirmationId, ...summary(u, rows) };
}

export async function place(q: Query, u: User, confirmationId: string, acknowledgeHighValue = false, now = new Date()) {
  const rows = await checkedCart(q, u, now);
  const cart = summary(u, rows);
  if (cart.needsHighValueConfirmation && !acknowledgeHighValue) throw new Refusal("Total is above ₹2000. Ask the user to confirm again.");
  // One statement claims the id, so two parallel calls cannot both order.
  const claimed = await q(`UPDATE confirmations SET used = true WHERE id = $1 AND user_id = $2 AND cart_hash = $3
    AND NOT used AND expires_at > now() RETURNING id`, [confirmationId, u.id, hash(rows)]);
  if (!claimed.length) throw new Refusal("Confirmation is invalid, expired, used, or the cart changed. Preview again.");
  const orderId = randomUUID();
  await q(`INSERT INTO orders (id, user_id, summary, placed_at) VALUES ($1,$2,$3::jsonb,$4)`, [orderId, u.id, JSON.stringify(cart), now.toISOString()]);
  await q(`DELETE FROM cart_items WHERE user_id = $1`, [u.id]);
  return { orderId, status: "PLACED", ...cart };
}

// Status is derived from elapsed time, so the simulator survives server restarts.
export async function track(q: Query, u: User, orderId: string, now = new Date()) {
  const [o] = await q(`SELECT * FROM orders WHERE id = $1 AND user_id = $2`, [orderId, u.id]);
  if (!o) throw new Refusal("No such order", 404);
  const minutes = (now.getTime() - new Date(o.placed_at).getTime()) / 60000;
  const prep = Math.max(...o.summary.items.map((i: any) => i.etaMinutes));
  const status = o.cancelled ? "CANCELLED" : minutes < 1 ? "PLACED" : minutes < 2 ? "ACCEPTED"
    : minutes < prep / 2 ? "PREPARING" : minutes < prep ? "OUT_FOR_DELIVERY" : "DELIVERED";
  return { orderId, status, ...o.summary };
}

export async function cancel(q: Query, u: User, orderId: string, now = new Date()) {
  const order = await track(q, u, orderId, now);
  if (!["PLACED", "ACCEPTED"].includes(order.status)) throw new Refusal(`Cannot cancel: order is ${order.status}`);
  await q(`UPDATE orders SET cancelled = true WHERE id = $1 AND user_id = $2`, [orderId, u.id]);
  return { ...order, status: "CANCELLED" };
}
