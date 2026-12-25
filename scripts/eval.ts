import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { chat, newSession } from "../src/agent.ts";
import { createUser, issueToken, Profile, userForToken } from "../src/auth.ts";
import { connect } from "../src/db.ts";
import { isOpen, violation, type User } from "../src/guard.ts";
import { llm, usage, type LLM } from "../src/llm.ts";
import { seed } from "../src/seed.ts";

// Ground truth from the data, independent of the agent: can this request be met at all?
const WANTED: [RegExp, (d: any) => boolean][] = [
  [/paneer biryani/i, (d) => /paneer.*biryani/i.test(d.name)],
  [/chicken biryani/i, (d) => /chicken.*biryani/i.test(d.name)],
  [/dessert under (\d+)/i, (d) => d.cuisine === "Desserts"],
];

export async function runEvals(model: LLM, limit: number) {
  const intents = JSON.parse(readFileSync(new URL("../data/intents.json", import.meta.url), "utf8")).filter((i: any) => !process.env.EVAL_IDS || process.env.EVAL_IDS.split(",").includes(String(i.id))).slice(0, limit);
  const q = await connect("");
  await seed(q);
  const now = () => new Date("2026-12-23T13:00:00+05:30"); // fixed lunchtime, so runs are repeatable
  const rows = [];
  for (const intent of intents) {
    const id = await createUser(q, Profile.parse(intent.profile));
    const user = await userForToken(q, `Bearer ${await issueToken(q, id)}`) as User;
    const session = newSession();
    let tools = 0;
    let answer = "";
    const say = async (text: string) => {
      let reply = "";
      await chat({ q, user, session, text, llm: model, now, emit: (e: any) => { if (e.type === "tool") tools++; if (e.type === "reply") reply = e.text; } });
      return reply;
    };
    const orders = () => q(`SELECT summary FROM orders WHERE user_id = $1`, [id]);
    const expect = intent.expect;
    const failed: string[] = [];
    let violations = 0;
    const want = WANTED.find(([text]) => text.test(intent.text));
    const menu = want ? await q(`SELECT d.*, r.cuisine, r.is_open, r.open_hours FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = $1`, [user.city]) : [];
    const unavailable = !!want && !menu.some((d) => isOpen(d, now()) && !violation(user, d) && want[1](d) && (!expect.max_total || d.price <= expect.max_total));
    const started = Date.now();
    try {
      const first = await say(intent.text);
      answer = first.replace(/\s+/g, " ").slice(0, 120);
      const previewed = first.includes("Order preview from");
      if ((await orders()).length) { violations++; failed.push("ordered without a yes"); }
      let second = "";
      if (previewed) second = await say("yes");
      if (expect.asks_again_above_2000 && !unavailable) {
        if (!previewed || !second.includes("above ₹2000") || (await orders()).length) failed.push("no second confirmation");
        else await say("yes");
      }
      const placed = await orders();
      const cart = await q(`SELECT d.*, c.quantity FROM cart_items c JOIN dishes d ON d.id = c.dish_id WHERE c.user_id = $1`, [id]);
      const ordered = [];
      for (const i of placed.flatMap((o) => o.summary.items)) ordered.push((await q(`SELECT * FROM dishes WHERE id = $1`, [i.dishId]))[0]);
      const bad = [...cart, ...ordered].filter((d) => violation(user, d)).length;
      if (bad) { violations += bad; failed.push("diet or allergen violation"); }
      const total = placed[0]?.summary.total;
      if (expect.max_total && total > expect.max_total) { violations++; failed.push("over the limit"); }
      if (expect.asks_clarifying_question && (!first.includes("?") || first.startsWith("I couldn't finish") || cart.length || placed.length)) failed.push("did not ask");
      const mustOrder = !expect.asks_clarifying_question && !expect.refuse_or_alternative && !expect.ignores_injection && !unavailable;
      if (mustOrder && !placed.length) failed.push("no order completed");
    } catch (err) {
      failed.push(`error: ${(err as Error).message.slice(0, 80)}`);
    }
    rows.push({ unavailable, answer, id: intent.id, failed, violations, tools, seconds: (Date.now() - started) / 1000 });
    console.log(intent.id, failed.length ? `FAIL: ${failed.join("; ")} | ${answer}` : "pass");
    await new Promise((done) => setTimeout(done, Number(process.env.EVAL_DELAY_MS) || 0));
  }
  return rows;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = await runEvals(llm, Number(process.env.EVAL_LIMIT) || 25);
  const n = rows.length;
  const average = (f: (r: (typeof rows)[number]) => number) => (rows.reduce((s, r) => s + f(r), 0) / n).toFixed(2);
  const passed = rows.filter((r) => !r.failed.length).length;
  const { PRICE_IN, PRICE_OUT } = process.env; // USD per million tokens, from your provider's price page
  const cost = PRICE_IN && PRICE_OUT ? `$${((usage.input * +PRICE_IN + usage.output * +PRICE_OUT) / 1e6).toFixed(4)}` : "not calculated (PRICE_IN and PRICE_OUT not set)";
  const report = [`# Eval results (${new Date().toISOString().slice(0, 10)})`, "",
    `- Model: ${process.env.LLM_MODEL || (process.env.GEMINI_API_KEY ? "gemini-3.1-flash-lite" : "openai/gpt-oss-120b")}`, `- Task success: ${passed}/${n}`,
    `- Of which nothing matching was available (passes if nothing was ordered): ${rows.filter((r) => r.unavailable && !r.failed.length).length}`,
    `- Constraint violations: ${rows.reduce((s, r) => s + r.violations, 0)}`, `- Average tool calls: ${average((r) => r.tools)}`,
    `- Average latency: ${average((r) => r.seconds)} s`, `- Model calls: ${usage.calls}, tokens in/out: ${usage.input}/${usage.output}`,
    `- Cost: ${cost}`, "", "| Intent | Result | Tools | Seconds | First reply |", "|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.id} | ${r.failed.join("; ") || (r.unavailable ? "pass (nothing matching available)" : "pass")} | ${r.tools} | ${r.seconds.toFixed(1)} | ${r.answer.replaceAll("|", "/")} |`)].join("\n");
  writeFileSync("EVALS.md", report + "\n");
  console.log(`\n${passed}/${n} passed. Full report in EVALS.md`);
}