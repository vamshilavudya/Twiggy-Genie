import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as shop from "./commerce.ts";
import type { Query } from "./db.ts";
import type { User } from "./guard.ts";

const Dish = z.object({ dishId: z.string(), name: z.string(), price: z.number(), vegType: z.string(), spice: z.number(), allergens: z.array(z.string()), rating: z.number(), etaMinutes: z.number() });
const Cart = {
  restaurantId: z.string().nullable(), restaurant: z.string().nullable(),
  items: z.array(Dish.extend({ quantity: z.number() })), total: z.number(),
  overBudget: z.boolean(), needsHighValueConfirmation: z.boolean(), etaMinutes: z.number(),
};
const Order = { ...Cart, orderId: z.string(), status: z.string() };

// A new server per request, bound to the authenticated user: no tool accepts a user id.
export function createMcpServer(q: Query, user: User, now: () => Date) {
  const server = new McpServer({ name: "twiggy", version: "1.0.0" });

  function tool(name: string, description: string, input: z.ZodRawShape, output: z.ZodRawShape, run: (args: any) => Promise<object>) {
    server.registerTool(name, { description, inputSchema: input, outputSchema: output }, (async (args: any) => {
      try {
        const result = (await run(args)) as Record<string, unknown>;
        return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
      } catch (err) {
        if (!(err instanceof shop.Refusal)) console.error(err);
        const text = err instanceof shop.Refusal ? err.message : "Server error";
        return { content: [{ type: "text", text }], isError: true };
      }
    }) as any);
  }

  tool("search_restaurants", "Search open restaurants in the user's city. Only returns dishes safe for the user's diet and allergies.",
    { query: z.string().optional().describe("Words from a dish name only, never words like lunch or dinner"), cuisine: z.string().optional().describe("South Indian, North Indian, Chinese, Street Food, Healthy, Seafood, Biryani or Desserts"), veg: z.boolean().optional(),
      max_price: z.number().positive().optional(), min_rating: z.number().optional(), min_spice: z.number().optional(), max_eta_minutes: z.number().positive().optional() },
    { restaurants: z.array(z.object({ restaurantId: z.string(), name: z.string(), cuisine: z.string(), rating: z.number(), dishes: z.array(Dish) })) },
    async (a) => ({ restaurants: await shop.search(q, user, { query: a.query, cuisine: a.cuisine, veg: a.veg, maxPrice: a.max_price,
      minRating: a.min_rating, minSpice: a.min_spice, maxEtaMinutes: a.max_eta_minutes }, now()) }));

  tool("get_menu", "Menu of one restaurant, limited to dishes safe for this user.",
    { restaurant_id: z.string() },
    { restaurantId: z.string(), name: z.string(), open: z.boolean(), deliversToYou: z.boolean(), dishes: z.array(Dish) },
    (a) => shop.menu(q, user, a.restaurant_id, now()));

  tool("add_to_cart", "Put a dish in the cart. quantity is the TOTAL wanted of that dish (not an increment); 0 removes it.",
    { dish_id: z.string(), quantity: z.number().int().min(0).max(50).default(1) }, Cart,
    (a) => shop.setItem(q, user, { dishId: a.dish_id, quantity: a.quantity }, now()));

  tool("view_cart", "Show the current cart and total.", {}, Cart, () => shop.viewCart(q, user));

  tool("preview_order", "Check the cart and get a confirmation_id, valid for 5 minutes. Show this preview to the user and wait for a yes before place_order.",
    {}, { ...Cart, confirmationId: z.string() }, () => shop.preview(q, user, now()));

  tool("place_order", "Place the previewed order. Call only after the user has said yes.",
    { confirmation_id: z.string(), acknowledge_high_value: z.boolean().optional().describe("Only after the user separately approves a total above 2000 rupees") },
    Order, (a) => shop.place(q, user, a.confirmation_id, a.acknowledge_high_value === true, now()));

  tool("track_order", "Current status of an order.", { order_id: z.string() }, Order, (a) => shop.track(q, user, a.order_id, now()));
  tool("cancel_order", "Cancel an order that is not yet being prepared.", { order_id: z.string() }, Order, (a) => shop.cancel(q, user, a.order_id, now()));
  return server;
}
