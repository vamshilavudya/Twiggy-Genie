import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { connect } from "../src/db.ts";
import { seed } from "../src/seed.ts";
import { createApp } from "../src/app.ts";

test("MCP: auth, tool names, order flow, expiry", async () => {
  const q = await connect("");
  await seed(q);
  const server = createApp(q, () => new Date("2026-12-23T13:00:00+05:30")).listen(0);
  const base = `http://localhost:${(server.address() as { port: number }).port}`;
  assert.equal((await fetch(base + "/mcp", { method: "POST" })).status, 401);

  const { token } = await (await fetch(base + "/api/eval/token", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: [], city: "Hyderabad" }) })).json();
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));

  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, ["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"]);
  const call = async (name: string, args: object = {}) => (await client.callTool({ name, arguments: args as Record<string, unknown> })) as any;
  const ok = async (name: string, args: object = {}) => { const r = await call(name, args); assert.ok(!r.isError, r.content[0].text); return r.structuredContent; };

  await ok("get_menu", { restaurant_id: "R001" });
  const found = await ok("search_restaurants", {});
  await ok("add_to_cart", { dish_id: found.restaurants[0].dishes[0].dishId });
  await ok("view_cart");

  const stale = await ok("preview_order");
  await q(`UPDATE confirmations SET expires_at = now() - interval '1 second'`);
  assert.ok((await call("place_order", { confirmation_id: stale.confirmationId })).isError);

  const { confirmationId } = await ok("preview_order");
  const order = await ok("place_order", { confirmation_id: confirmationId });
  assert.ok((await call("place_order", { confirmation_id: confirmationId })).isError);
  await ok("track_order", { order_id: order.orderId });
  await ok("cancel_order", { order_id: order.orderId });
  await client.close();
  server.close();
});
