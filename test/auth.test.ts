import { test } from "node:test";
import assert from "node:assert/strict";
import { connect } from "../src/db.ts";
import { seed } from "../src/seed.ts";
import { createApp } from "../src/app.ts";

test("seed, eval token, signup, login, isolation", async () => {
  const q = await connect("");
  await seed(q);
  await seed(q); // safe to run on every start
  const [n] = await q(`SELECT (SELECT count(*) FROM restaurants)::int r, (SELECT count(*) FROM dishes)::int d`);
  assert.deepEqual(n, { r: 120, d: 3000 });

  const server = createApp(q).listen(0);
  const base = `http://localhost:${(server.address() as { port: number }).port}`;
  const post = (path: string, body: object) =>
    fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const me = (token: string) => fetch(base + "/api/me", { headers: { authorization: `Bearer ${token}` } });

  const profile = { diet: "jain", allergens: ["gluten"], city: "Pune", budget: 400 };
  const a = await (await post("/api/eval/token", profile)).json();
  const b = await (await post("/api/eval/token", { ...profile, diet: "veg" })).json();
  assert.equal((await (await me(a.token)).json()).diet, "jain");
  assert.equal((await (await me(b.token)).json()).diet, "veg");
  assert.equal((await me("nope")).status, 401);
  assert.equal((await post("/api/eval/token", { ...profile, allergens: ["nuts"] })).status, 400);

  const account = { ...profile, email: "A@x.com", password: "password123" };
  assert.equal((await post("/api/signup", account)).status, 201);
  assert.equal((await post("/api/signup", account)).status, 409);
  assert.equal((await post("/api/login", account)).status, 200);
  assert.equal((await post("/api/login", { ...account, password: "wrong-password" })).status, 401);
  server.close();
});
