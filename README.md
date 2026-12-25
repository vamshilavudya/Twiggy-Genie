# Twiggy Genie
Food ordering for AI assistants: a commerce API and a remote MCP server and Genie, a web agent.
Design notes: [ARCHITECTURE.md](ARCHITECTURE.md).

## Setup (Node 22)
    npm install #npm.cmd install
    cp .env.example .env    # optional; works without a database URL
    npm run dev             # http://localhost:3000, seeds on start
    npm test #npm.cmd install

`.env.example` lists every setting. Genie needs `GEMINI_API_KEY` or `GROQ_API_KEY`; then open http://localhost:3000.

## Evals
    npm run eval            # 25 sample intents against your model, writes EVALS.md
Set `EVAL_LIMIT=40` in `.env` to run all of them. The clock is fixed at 1 PM IST.

## Deploy
Create a Render Blueprint from this repo (`render.yaml`) and set `DATABASE_URL` (Neon) and `GEMINI_API_KEY`.

Restaurants follow their opening hours in India time, so few or none are open late at night.

## Test login
`demo@twiggy.test` / `twiggy-demo-123` (vegetarian, peanut allergy, Hyderabad), via `POST /api/login`.

## Get a test token
    curl -X POST localhost:3000/api/eval/token -H 'content-type: application/json' \
      -d '{"diet":"veg","allergens":["peanut"],"city":"Hyderabad","budget":500}'

diet: veg, jain, eggetarian, nonveg. allergens: dairy, gluten, soy, peanut, tree_nut, egg, shellfish.

## Connect an MCP client
    npx @modelcontextprotocol/inspector
Choose Streamable HTTP, URL `http://localhost:3000/mcp`, header `Authorization: Bearer <token>`.

Tools: search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order, cancel_order.

## Feature status
- [x] Seeding, signup, login, per-user tokens, eval token
- [x] Commerce API, order simulator, diet and allergen guardrails
- [x] MCP server (tested with the MCP TypeScript SDK client)
- [ ] Manual check in MCP Inspector, Claude Desktop or Cursor
- [x] Genie web app: chat, visible tool calls, cart panel, confirmation in code (tested with a fake model)
- [ ] Genie checked with a real model; token-by-token streaming
- [x] "Order my usual", voice input and spoken replies (voice needs a browser check)
- [x] Eval script
- [ ] Eval results: see EVALS.md once run with a real model
- [ ] Deployment (live link will go here)

## AI usage log
- 23-25 Dec: Claude profiled the dataset and wrote the first versions of the database, auth, Commerce API, guardrails, MCP server, tests and docs.
- 25 Dec: Claude wrote the Genie agent, web page, voice input, eval script, tests and deployment config.
