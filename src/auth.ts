import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import type { Query } from "./db.ts";

const CITIES: Record<string, [number, number]> = {
  Bengaluru: [12.9716, 77.5946], Mumbai: [19.076, 72.8777], Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867], Chennai: [13.0827, 80.2707], Pune: [18.5204, 73.8567],
};
const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;

export const Profile = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z.array(z.enum(ALLERGENS)).default([]), // unknown allergens are rejected, never ignored
  city: z.enum(Object.keys(CITIES) as [string, ...string[]]),
  budget: z.number().int().positive().default(500),
  address: z.string().min(1).max(300).optional(),
});
export const Credentials = z.object({
  email: z.string().email().transform((e) => e.toLowerCase()),
  password: z.string().min(8).max(100),
});

const scryptAsync = promisify(scrypt) as (p: string, s: string, n: number) => Promise<Buffer>;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${(await scryptAsync(password, salt, 64)).toString("hex")}`;
}
export async function checkPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  return timingSafeEqual(await scryptAsync(password, salt, 64), Buffer.from(hash, "hex"));
}

export async function createUser(q: Query, p: z.infer<typeof Profile>, email?: string, passwordHash?: string) {
  const id = randomUUID();
  const [lat, lng] = CITIES[p.city]; // city centre stands in for geocoding
  await q(`INSERT INTO users VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10)`,
    [id, email ?? null, passwordHash ?? null, p.diet, JSON.stringify(p.allergens), p.city,
     p.address ?? `${p.city} city centre`, lat, lng, p.budget]);
  return id;
}

// Only the hash is stored, so a database leak does not leak usable tokens.
export async function issueToken(q: Query, userId: string) {
  const token = randomBytes(32).toString("base64url");
  await q(`INSERT INTO tokens VALUES ($1,$2, now() + interval '60 days')`, [sha256(token), userId]);
  return token;
}
export async function userForToken(q: Query, header = "") {
  if (!header.startsWith("Bearer ")) return null;
  const [user] = await q(`SELECT u.id, u.email, u.diet, u.allergens, u.city, u.address, u.lat, u.lng, u.budget
    FROM tokens t JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = $1 AND t.expires_at > now()`, [sha256(header.slice(7))]);
  return user ?? null;
}
