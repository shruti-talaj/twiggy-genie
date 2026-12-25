# Architecture

```mermaid
flowchart LR
  Browser[Genie web app] -->|SSE chat / REST| API[Node HTTP service]
  MCPClient[Claude / Cursor / MCP Inspector] -->|Streamable HTTP + Bearer| MCP[/mcp JSON-RPC]
  API --> Agent[Genie agent]
  Agent -->|Search text, dish names and prior search flag| Model[Gemini structured extraction]
  Agent --> Tools[Shared tool handlers]
  MCP --> Tools
  Tools --> Commerce[Commerce functions]
  Commerce --> Catalog[(Seeded JSON catalog)]
  Commerce --> State[(Single-process cache, sessions and carts)]
  Commerce --> Store[(SQLite or hosted Turso)]
  Simulator --> Store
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

The accounts table holds registered users, profile JSON and salted password hashes. The orders table references accounts by user ID and stores immutable purchased items alongside status history in a JSON snapshot. The server reloads these rows at startup. Orders count once per dish ID, regardless of quantity. The recommendation excludes cancelled orders and checks current eligibility. Browser guests cannot preview or place orders. Evaluation tokens remain isolated and can exercise simulated checkout.

The supplied JSON files remain the catalog source of truth. No data is written to them at runtime.

## Ordering and safety

Commerce checks the projected total before adding or changing a quantity and rechecks the saved budget at preview and placement. A failed budget check leaves the cart unchanged. During a swap Genie removes the old item before adding its replacement synchronously, restoring the old item if the add fails.

Genie and the MCP endpoint dispatch through `runTool` in `src/tools.mjs`. The default `add_to_cart` action increments quantity. Pass `action: "set"` with a positive quantity to edit a line, or `action: "remove"` to remove it. Genie previews the result after each completed edit.

Example walkthrough: “something nice” prompts one question. Ask for “something spicy with paneer under 500”, select a number, then say “make it two” and “swap the paneer for something less spicy”. Early swaps sometimes selected another size of the same dish. Genie now excludes those variants, prefers the same restaurant and may use another eligible restaurant if needed. It shows the new dish, price and spice change before asking for confirmation. “Yes, but wait” does not authorize placement.

Genie recognizes catalog terms, dietary constraints, quantities, prices and delivery windows. When there is no actionable signal, it asks for a dish, cuisine or budget. A search returns up to three distinct choices. The server keeps choices per user and checks the list ID on card clicks. A new selection must still satisfy the filters before it can enter the cart. “My usual” ranks previously ordered dishes by frequency, excludes cancelled orders and checks current eligibility.

The server owns each confirmation because a chat reply alone cannot establish which cart a user saw. An edit invalidates the preview even if the quantity later returns to its old value. Genie requires two approvals above ₹2,000. External MCP clients must gather the extra approval and explicitly pass `confirm_above_2000`. The server verifies the flag and preview, while the client controls the human interaction.

The MCP adapter validates input fields and exposes per-tool response schemas from `src/schemas.mjs`. Restaurant descriptions are removed at catalog load. Local MCP Inspector 2.20.0 listed eight tools and returned 18 restaurants for a default Bengaluru guest. The chat path invokes commerce functions directly in the same process.

Search, menu reads, cart writes and preview all call the same profile filter. `add_to_cart` rejects items outside the user's diet, allergen restrictions, or closed restaurants. Paneer/panner and milk/dairy profile terms are normalized to the dairy restriction; paneer dishes are blocked for that profile even if an individual menu row omits its dairy tag. `preview_order` rechecks those conditions and snapshots the cart. `place_order` requires an unexpired, unused confirmation for the same user and an unchanged cart. The app asks for explicit confirmation before invoking it. Restaurant descriptions are not passed to the agent as commands or evaluated as code.

ETA uses Haversine distance from the restaurant to profile coordinates, assuming 25 km/h travel, then adds dataset prep time. If the profile has only a city, the city center is used as the delivery coordinate.

## Shared carts and suggestions

The authenticated host starts or ends sharing through POST /api/group/start and /api/group/end. GET /api/group/host restores the active invitation. A random 192-bit key travels in the URL fragment and is submitted in the body of POST /api/group/view or /api/group/add alongside a separate guest or account bearer token. Members get a filtered menu and cart summary. Each add rechecks the host city, open status, remaining budget and both profiles, then runs add_to_cart as the host. This invalidates prior confirmations and clears pending chat choices. The host polls every four seconds and the shared page every ten.

Invites are in memory for one server process and expire after 30 minutes, host logout, profile replacement, checkout, explicit revocation or restart. A shared link grants no access to checkout or account history. Group items count towards the host’s order history.

Meal ranking uses the server clock in IST. Browser dictation only edits the draft. Optional recorded prompts follow chat events and cannot trigger tool calls.

## Trade-offs

- The single-process cache loads registered accounts and order history at startup. Writes to SQLite or Turso complete before success is returned. The simulator retries failed status updates. Sessions, carts, confirmations and guest/evaluation users are temporary. This suits a small dataset. Multiple workers would require transactional shared carts, confirmations, database-backed reads and coordinated order transitions.
- Gemini receives the current request, a flag for previous search availability and an enum of base dish names. Preferred names influence ranking only. The server retains the previous query for follow-ups and checks budget, ETA, diet and exclusions locally. When a named dish has no matches, the server can drop the name constraint and label the results as alternatives. The model cannot issue tool calls or confirm a cart. Missing credentials, malformed responses, provider errors and timeouts fall back to local parsing.
- After Genie places an order, the browser opens an authenticated SSE stream for that user-owned order. The 30-second simulator pushes each new lifecycle status into the chat; the stream closes when the order is delivered or cancelled.
- MCP uses the Streamable HTTP JSON-RPC request/response flow directly, with bearer auth on every request. This avoids an SDK runtime dependency; clients should send the MCP initialize handshake before tools/list and tools/call.
- The simulator checks orders every second. Each order stays in its current stage for at least 30 seconds from its last history timestamp. Delivered and cancelled orders stop advancing. This demo clock runs independently of the delivery ETA.
