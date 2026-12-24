# Twiggy Genie
Food ordering for AI assistants: a commerce API and a remote MCP server (Genie web agent in progress).
Design notes: [ARCHITECTURE.md](ARCHITECTURE.md).

## Setup (Node 22)
    npm install
    cp .env.example .env    # optional; works without a database URL
    npm run dev             # http://localhost:3000, seeds on start
    npm test

`.env.example` lists `DATABASE_URL` (hosted Postgres; empty uses an embedded one) and `PORT`.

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
- [ ] Genie web app
- [ ] Evals (results will go here)
- [ ] Deployment (live link will go here)

## AI usage log
- 23 Dec: Claude profiled the dataset and wrote the first versions of the database, auth, Commerce API, guardrails, MCP server, tests and docs.
