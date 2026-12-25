import { test } from "node:test";
import assert from "node:assert/strict";
import { connect } from "../src/db.ts";
import { seed } from "../src/seed.ts";
import * as shop from "../src/commerce.ts";
import { violation, type User } from "../src/guard.ts";
import { chat, newSession } from "../src/agent.ts";
import { createUser, issueToken, userForToken, Profile } from "../src/auth.ts";
import { runEvals } from "../scripts/eval.ts";

const now = () => new Date("2026-12-23T13:00:00+05:30");

test("traps, usual order and eval runner", async () => {
  const q = await connect("");
  await seed(q);
  const id = await createUser(q, Profile.parse({ diet: "jain", allergens: ["gluten", "dairy"], city: "Mumbai" }));
  const user = await userForToken(q, `Bearer ${await issueToken(q, id)}`) as User;

  // Menus of every restaurant: nothing unsafe and no untrusted description text.
  for (const r of await q(`SELECT id, description FROM restaurants`)) {
    const menu = await shop.menu(q, user, r.id, now());
    assert.ok(!JSON.stringify(menu).includes(r.description));
    for (const d of menu.dishes) assert.equal(violation(user, { veg_type: d.vegType, jain_friendly: true, allergens: d.allergens }), null);
  }

  const dishId = (await shop.search(q, user, {}, now()))[0].dishes[0].dishId;
  await shop.setItem(q, user, { dishId, quantity: 1 }, now());
  await shop.place(q, user, (await shop.preview(q, user, now())).confirmationId, false, now());
  let reply = "";
  await chat({ q, user, session: newSession(), text: "order my usual", now, llm: async () => { throw new Error("no model needed"); },
    emit: (e: any) => { if (e.type === "reply") reply = e.text; } });
  assert.match(reply, /Order preview/);

  const rows = await runEvals(async () => ({ role: "assistant", content: "What would you like?" }), 4);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[3].failed, []); // "something nice" is answered with a question
});
