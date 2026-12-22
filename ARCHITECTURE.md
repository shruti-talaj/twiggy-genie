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
  State -->|status changes| Events[Authenticated order SSE]
  Events -->|push status into chat| Browser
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

Genie recognizes catalog terms, dietary constraints, quantities, prices and delivery windows. When there is no actionable signal, it asks for a dish, cuisine or budget. A search returns up to three distinct choices. The server keeps choices per user and checks the list ID on card clicks. A new selection must still satisfy the filters before it can enter the cart. “My usual” ranks previously ordered dishes by frequency, excludes cancelled orders and checks current eligibility.

The server owns each confirmation because a chat reply alone cannot establish which cart a user saw. An edit invalidates the preview even if the quantity later returns to its old value. Genie requires two approvals above ₹2,000. External MCP clients must gather the extra approval and explicitly pass `confirm_above_2000`. The server verifies the flag and preview, while the client controls the human interaction.

The MCP adapter validates input fields and exposes per-tool response schemas from `src/schemas.mjs`. Restaurant descriptions are removed at catalog load. Local MCP Inspector 2.20.0 listed eight tools and returned 18 restaurants for a default Bengaluru guest. The chat path invokes commerce functions directly in the same process.

Search, menu reads, cart writes and preview all call the same profile filter. `add_to_cart` rejects items outside the user's diet, allergen restrictions, or closed restaurants. Paneer/panner and milk/dairy profile terms are normalized to the dairy restriction; paneer dishes are blocked for that profile even if an individual menu row omits its dairy tag. `preview_order` rechecks those conditions and snapshots the cart. `place_order` requires an unexpired, unused confirmation for the same user and an unchanged cart. The app asks for explicit confirmation before invoking it. Restaurant descriptions are not passed to the agent as commands or evaluated as code.

ETA uses Haversine distance from the restaurant to profile coordinates, assuming 25 km/h travel, then adds dataset prep time. If the profile has only a city, the city center is used as the delivery coordinate.

## Trade-offs

- The project uses only Node built-ins and JSON seed files so the evaluator can run it without provisioning a database or model key. Runtime state is process-local and does not survive restarts; use Postgres and a durable queue for a multi-instance service.
- The Genie agent uses constrained intent parsing, not an LLM. This makes profile enforcement predictable and costs zero API calls, but conversational coverage is narrower than a model-backed agent. Its visible tool trace and cart interaction use the same core tools as MCP.
- After Genie places an order, the browser opens an authenticated SSE stream for that user-owned order. The 30-second simulator pushes each new lifecycle status into the chat; the stream closes when the order is delivered or cancelled.
- MCP uses the Streamable HTTP JSON-RPC request/response flow directly, with bearer auth on every request. This avoids an SDK runtime dependency; clients should send the MCP initialize handshake before tools/list and tools/call.
- The simulator checks orders every second. Each order stays in its current stage for at least 30 seconds from its last history timestamp. Delivered and cancelled orders stop advancing. This demo clock runs independently of the delivery ETA.
