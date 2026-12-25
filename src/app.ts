import express, { type ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import type { Query } from "./db.ts";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpServer } from "./mcp.ts";
import { fileURLToPath } from "node:url";
import { chat, newSession, type Session } from "./agent.ts";
import { llm as defaultLlm } from "./llm.ts";
import * as shop from "./commerce.ts";
import type { User } from "./guard.ts";
import { Credentials, Profile, checkPassword, createUser, hashPassword, issueToken, userForToken } from "./auth.ts";

export function createApp(q: Query, now = () => new Date(), llm = defaultLlm) {
  const app = express();
  app.set("trust proxy", 1);
  const attempts = new Map<string, { n: number; until: number }>();
  app.use(express.json({ limit: "20kb" }));

  app.use(express.static(fileURLToPath(new URL("../public", import.meta.url))));
  const sessions = new Map<string, Session>();
  const busy = new Set<string>();
  app.get("/health", (_req, res) => { res.json({ ok: true }); });

  // Contract endpoint for the automated tests: a fresh user every call.
  app.post("/api/eval/token", async (req, res) => {
    const id = await createUser(q, Profile.parse(req.body));
    res.json({ token: await issueToken(q, id) });
  });

  app.post("/api/signup", async (req, res) => {
    const { email, password } = Credentials.parse(req.body);
    const id = await createUser(q, Profile.parse(req.body), email, await hashPassword(password));
    res.status(201).json({ token: await issueToken(q, id) });
  });

  app.post("/api/login", async (req, res) => {
    const { email, password } = Credentials.parse(req.body);
    const key = `${req.ip}:${email}`;
    const seen = attempts.get(key);
    const entry = seen && seen.until > Date.now() ? seen : { n: 0, until: Date.now() + 15 * 60_000 };
    if (entry.n >= 10) { res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." }); return; }
    attempts.set(key, { ...entry, n: entry.n + 1 });
    const [user] = await q(`SELECT id, password_hash FROM users WHERE email = $1`, [email]);
    if (!user || !(await checkPassword(password, user.password_hash))) {
      res.status(401).json({ error: "Wrong email or password" });
      return;
    }
    attempts.delete(key);
    res.json({ token: await issueToken(q, user.id) });
  });

  app.get("/api/me", async (req, res) => {
    const user = await userForToken(q, req.headers.authorization);
    if (!user) { res.status(401).json({ error: "Invalid or expired token" }); return; }
    res.json(user);
  });

  const route = (method: "get" | "post" | "put", path: string, run: (u: User, req: express.Request) => Promise<unknown>) => {
    app[method](path, async (req, res) => {
      const user = await userForToken(q, req.headers.authorization);
      if (!user) { res.status(401).json({ error: "Invalid or expired token" }); return; }
      res.json(await run(user as User, req));
    });
  };
  const id = (req: express.Request) => String(req.params.id);
  route("get", "/api/search", (u, req) => shop.search(q, u, shop.Search.parse(req.query), now()));
  route("get", "/api/restaurants/:id/menu", (u, req) => shop.menu(q, u, id(req), now()));
  route("get", "/api/cart", (u) => shop.viewCart(q, u));
  route("put", "/api/cart", (u, req) => shop.setItem(q, u, shop.Item.parse(req.body), now()));
  route("post", "/api/cart/preview", (u) => shop.preview(q, u, now()));
  route("post", "/api/orders", (u, req) => shop.place(q, u, String(req.body?.confirmationId), req.body?.acknowledgeHighValue === true, now()));
  route("get", "/api/orders/:id", (u, req) => shop.track(q, u, id(req), now()));
  route("post", "/api/orders/:id/cancel", (u, req) => shop.cancel(q, u, id(req), now()));

  app.post("/api/chat", async (req, res) => {
    const user = (await userForToken(q, req.headers.authorization)) as User | null;
    if (!user) { res.status(401).json({ error: "Invalid or expired token" }); return; }
    const text = String(req.body?.message ?? "").trim().slice(0, 1000);
    if (!text) { res.status(400).json({ error: "Empty message" }); return; }
    if (busy.has(user.id)) { res.status(429).json({ error: "Still working on your last message" }); return; }
    busy.add(user.id);
    res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    const emit = (event: object) => { res.write(`data: ${JSON.stringify(event)}\n\n`); };
    const session = sessions.get(user.id) ?? newSession();
    sessions.set(user.id, session);
    try {
      await chat({ q, user, session, text, llm, now, emit });
    } catch (err) {
      console.error(err);
      emit({ type: "reply", text: "Something went wrong. Please try again in a minute." });
    } finally {
      busy.delete(user.id);
      res.end();
    }
  });

  app.post("/mcp", async (req, res) => {
    const user = await userForToken(q, req.headers.authorization);
    if (!user) { res.status(401).set("WWW-Authenticate", "Bearer").json({ error: "Invalid or expired token" }); return; }
    const server = createMcpServer(q, user as User, now);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined }); // stateless
    res.on("close", () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all("/mcp", (_req, res) => { res.status(405).set("Allow", "POST").end(); });

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof ZodError) { res.status(400).json({ error: err.issues }); return; }
    if (err instanceof shop.Refusal) { res.status(err.status).json({ error: err.message }); return; }
    if (err.code === "23505") { res.status(409).json({ error: "Email already registered" }); return; }
    if (err.status < 500) { res.status(err.status).json({ error: "Bad request" }); return; }
    console.error(err);
    res.status(500).json({ error: "Server error" });
  };
  app.use(onError);
  return app;
}
