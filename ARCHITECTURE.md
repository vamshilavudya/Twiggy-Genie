# Architecture

```mermaid
flowchart LR
  A[AI assistant] -- "/mcp + bearer token" --> M[MCP tools]
  G[Genie web app - planned] -.-> M
  C[REST client] -- /api --> R[REST routes]
  M --> S[commerce.ts]
  R --> S
  S --> U[guard.ts]
  S --> D[(Postgres)]
```

MCP and REST call the same functions, so the rules cannot differ between them.

## Data model
```mermaid
erDiagram
  restaurants ||--o{ dishes : has
  users ||--o{ tokens : has
  users ||--o{ cart_items : has
  dishes ||--o{ cart_items : in
  users ||--o{ confirmations : previews
  users ||--o{ orders : places
```
An order stores a JSON snapshot of the cart, so later price changes do not alter it.

## Safety
- Diet and allergens are checked when adding, previewing and placing.
- Restaurant descriptions are never returned, so injected text cannot reach a model.
- No tool can change the address or take a user id.
- A confirmation id is single-use, expires in 5 minutes and is tied to the user and cart.
- Tokens are stored hashed; passwords use salted scrypt.

## Trade-offs and limits
- The confirmation id proves a preview happened, not that a person said yes. An outside MCP client could preview and place by itself, or set acknowledge_high_value. Genie must enforce the user's yes in its own code.
- ETA uses straight-line distance at 20 km/h from the user's city centre.
- Order status is derived from elapsed time: no background worker.
- The budget is reported (overBudget), not enforced. No delivery fee or tax.
- add_to_cart sets the total quantity, so retries are safe.
- One restaurant per cart. No login rate limiting yet.
- Database writes are not wrapped in one transaction.
