import { test } from "node:test";
import assert from "node:assert/strict";
import { connect } from "../src/db.ts";
import { seed } from "../src/seed.ts";
import { createUser, issueToken, userForToken, Profile } from "../src/auth.ts";
import * as shop from "../src/commerce.ts";
import { isOpen, violation, type User } from "../src/guard.ts";

const noon = new Date("2026-12-23T12:00:00+05:30");

test("opening hours wrap past midnight", () => {
  const night = { is_open: true, open_hours: "18:00-02:00" };
  assert.equal(isOpen(night, new Date("2026-12-23T01:00:00+05:30")), true);
  assert.equal(isOpen(night, noon), false);
});

test("guardrails and confirmation flow", async () => {
  const q = await connect("");
  await seed(q);
  const make = async (extra: object) => {
    const id = await createUser(q, Profile.parse({ diet: "veg", city: "Pune", ...extra }));
    return await userForToken(q, `Bearer ${await issueToken(q, id)}`) as User;
  };
  const u = await make({ allergens: ["dairy"] });
  const other = await make({});

  const results = await shop.search(q, u, {}, noon);
  assert.ok(results.length);
  for (const d of results.flatMap((r) => r.dishes)) assert.ok(!d.allergens.includes("dairy") && d.vegType === "veg");

  const [bad] = await q(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id = restaurant_id
    WHERE r.city = 'Pune' AND r.is_open AND d.allergens ? 'dairy' LIMIT 1`);
  await assert.rejects(shop.setItem(q, u, { dishId: bad.id, quantity: 1 }, noon), /allergen/);
  assert.equal(violation({ ...u, diet: "jain" }, { veg_type: "veg", jain_friendly: false, allergens: [] }), "not allowed on a jain diet");

  const dishId = results[0].dishes[0].dishId;
  await shop.setItem(q, u, { dishId, quantity: 1 }, noon);
  const first = await shop.preview(q, u, noon);
  await assert.rejects(shop.place(q, u, "made-up", false, noon), /Confirmation/);
  await assert.rejects(shop.place(q, other, first.confirmationId, false, noon), /empty/);
  await shop.setItem(q, u, { dishId, quantity: 50 }, noon);
  await assert.rejects(shop.place(q, u, first.confirmationId, true, noon), /cart changed/);

  const second = await shop.preview(q, u, noon);
  await assert.rejects(shop.place(q, u, second.confirmationId, false, noon), /above/);
  const order = await shop.place(q, u, second.confirmationId, true, noon);
  await assert.rejects(shop.track(q, other, order.orderId, noon), /No such order/);
  assert.equal((await shop.cancel(q, u, order.orderId, noon)).status, "CANCELLED");
});
