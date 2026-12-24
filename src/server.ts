import { connect } from "./db.ts";
import { seed } from "./seed.ts";
import { createApp } from "./app.ts";
import { createUser, hashPassword, Profile } from "./auth.ts";

const q = await connect(process.env.DATABASE_URL, ".pgdata");
await seed(q);
// Public demo account, listed in the README.
const demo = "demo@twiggy.test";
if (!(await q(`SELECT 1 FROM users WHERE email = $1`, [demo])).length) {
  await createUser(q, Profile.parse({ diet: "veg", allergens: ["peanut"], city: "Hyderabad" }), demo, await hashPassword("twiggy-demo-123"));
}
const port = Number(process.env.PORT) || 3000;
createApp(q).listen(port, () => console.log(`Twiggy API on http://localhost:${port}`));
