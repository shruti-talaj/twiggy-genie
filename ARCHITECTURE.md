# Architecture

```mermaid
flowchart LR
  Browser[Genie web app] -->|SSE chat / REST| API[Node HTTP service]
  MCPClient[Claude / Cursor / MCP Inspector] -->|Streamable HTTP + Bearer| MCP[/mcp JSON-RPC]
  API --> Agent[Deterministic Genie agent]
  Agent --> Commerce[Commerce functions]
  MCP --> Commerce
  Commerce --> Catalog[(Seeded JSON catalog)]
  Commerce --> State[(In-process user, cart, order state)]
  Simulator[30 second status simulator] --> State
```

## Data model

- `Restaurant`: dataset ID, name, city, cuisine, coordinates, rating, open hours / status and price band.
- `Dish`: dataset ID, restaurant ID, name, veg type, Jain flag, spice level, allergen list, price, prep time and rating.
- `User`: UUID, email/password hash where applicable, and profile (`city`, address coordinates, diet, allergens, default budget).
- `Cart`: one per user; item rows retain dish / restaurant IDs, price, quantity, allergen and delivery ETA snapshots.
- `Order`: UUID-like public ID, owner user ID, copied cart lines, total, current status and timestamped history.
- `Confirmation`: random opaque ID, owner, exact cart snapshot, five-minute expiry and consumed flag.

The supplied JSON files remain the catalog source of truth. No data is written to them at runtime.

## Ordering and safety

Search, menu reads, cart writes and preview all call the same profile filter. `add_to_cart` rejects items outside the user's diet, allergen restrictions, or closed restaurants. `preview_order` rechecks those conditions and snapshots the cart. `place_order` requires an unexpired, unused confirmation for the same user and an unchanged cart. The app asks for explicit confirmation before invoking it. Restaurant descriptions are not passed to the agent as commands or evaluated as code.

ETA uses Haversine distance from the restaurant to profile coordinates, assuming 25 km/h travel, then adds dataset prep time. If the profile has only a city, the city center is used as the delivery coordinate.

## Trade-offs

- The project uses only Node built-ins and JSON seed files so the evaluator can run it without provisioning a database or model key. Runtime state is process-local and does not survive restarts; use Postgres and a durable queue for a multi-instance service.
- The Genie agent uses constrained intent parsing, not an LLM. This makes profile enforcement predictable and costs zero API calls, but conversational coverage is narrower than a model-backed agent. Its visible tool trace and cart interaction use the same core tools as MCP.
- MCP uses the Streamable HTTP JSON-RPC request/response flow directly, with bearer auth on every request. This avoids an SDK runtime dependency; clients should send the MCP initialize handshake before tools/list and tools/call.
- Order states advance one step per 30-second simulator tick. The simulator is intentionally simple and in memory.
