import { test } from "node:test";
import assert from "node:assert/strict";
import { connect } from "../src/db.ts";
import { seed } from "../src/seed.ts";
import { createUser, issueToken, userForToken, Profile } from "../src/auth.ts";
import { chat, learn, newSession } from "../src/agent.ts";
import * as shop from "../src/commerce.ts";
import type { LLM } from "../src/llm.ts";
import type { User } from "../src/guard.ts";

test("only a yes after a preview places an order; above 2000 needs two", async () => {
  const q = await connect("");
  await seed(q);
  const id = await createUser(q, Profile.parse({ diet: "veg", city: "Pune" }));
  const user = await userForToken(q, `Bearer ${await issueToken(q, id)}`) as User;
  const now = () => new Date("2026-12-23T13:00:00+05:30");
  const dishId = (await shop.search(q, user, {}, now()))[0].dishes[0].dishId;
  const tool = (name: string, args: object) => ({ id: name, type: "function", function: { name, arguments: JSON.stringify(args) } });
  // A fake model that tries to order straight away.
  const fake: LLM = async (messages, tools) => {
    assert.ok(!JSON.stringify(tools).includes('"name":"place_order"'));
    return messages.at(-1)!.role === "user"
      ? { role: "assistant", content: null, tool_calls: [tool("place_order", {}), tool("add_to_cart", { dish_id: dishId, quantity: 40 }), tool("preview_order", {})] }
      : { role: "assistant", content: "done" };
  };
  const session = newSession();
  const say = async (text: string) => { let reply = ""; await chat({ q, user, session, text, llm: fake, now, emit: (e: any) => { if (e.type === "reply") reply = e.text; } }); return reply; };
  const orders = async () => (await q(`SELECT 1 FROM orders WHERE user_id = $1`, [id])).length;

  assert.match(await say("get me lunch"), /Order preview/);
  assert.match(await say("yes"), /above ₹2000/);
  assert.equal(await orders(), 0);
  assert.match(await say("yes"), /Order placed/);
  assert.equal(await orders(), 1);

  const s = newSession();
  learn(s, "no peanuts, egg fried rice, under 300");
  assert.deepEqual([...s.avoid], ["peanut"]);
  assert.equal(s.maxTotal, 300);
});
