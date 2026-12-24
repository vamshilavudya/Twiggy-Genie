import { readFileSync } from "node:fs";
import type { Query } from "./db.ts";

const load = (name: string) => readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8");

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS restaurants (
    id text PRIMARY KEY, name text NOT NULL, city text NOT NULL, cuisine text NOT NULL,
    description text NOT NULL, lat float8 NOT NULL, lng float8 NOT NULL, rating float8 NOT NULL,
    open_hours text NOT NULL, is_open boolean NOT NULL, price_band int NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS dishes (
    id text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES restaurants(id), name text NOT NULL,
    veg_type text NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')), jain_friendly boolean NOT NULL,
    spice_level int NOT NULL, allergens jsonb NOT NULL, price int NOT NULL,
    prep_minutes int NOT NULL, rating float8 NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS users (
    id uuid PRIMARY KEY, email text UNIQUE, password_hash text,
    diet text NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
    allergens jsonb NOT NULL, city text NOT NULL, address text NOT NULL,
    lat float8 NOT NULL, lng float8 NOT NULL, budget int NOT NULL CHECK (budget > 0))`,
  `CREATE TABLE IF NOT EXISTS tokens (
    token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS cart_items (
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, dish_id text NOT NULL REFERENCES dishes(id),
    quantity int NOT NULL CHECK (quantity > 0), PRIMARY KEY (user_id, dish_id))`,
  `CREATE TABLE IF NOT EXISTS confirmations (
    id text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    cart_hash text NOT NULL, expires_at timestamptz NOT NULL, used boolean NOT NULL DEFAULT false)`,
  `CREATE TABLE IF NOT EXISTS orders (
    id text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    summary jsonb NOT NULL, placed_at timestamptz NOT NULL, cancelled boolean NOT NULL DEFAULT false)`,
];

export async function seed(q: Query) {
  for (const statement of SCHEMA) await q(statement);
  for (const table of ["restaurants", "dishes"]) {
    await q(`INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(null::${table}, $1::jsonb)
             ON CONFLICT (id) DO NOTHING`, [load(table)]);
  }
}
