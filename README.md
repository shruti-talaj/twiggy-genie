# Twiggy Genie

Twiggy Genie is a small commerce API, authenticated MCP server and web ordering agent backed by the supplied 120 restaurant / 3,000 dish catalog. It runs on Node 22+ with local SQLite or a hosted Turso database. The agent supports optional Gemini search interpretation with a local fallback; its visible tool calls are the same guarded commerce functions exposed through MCP.

## Live demo

- Web app: https://twiggy-genie-3hz1.onrender.com/
- Health check: https://twiggy-genie-3hz1.onrender.com/health
- MCP endpoint: `https://twiggy-genie-3hz1.onrender.com/mcp` (Streamable HTTP; send a bearer token from `/api/eval/token`)

## Run locally

```sh
npm ci
npm start
```

Open `http://localhost:3000`. The app creates a demo profile on first visit. Select Sign in → Create an account for an isolated test login. Sign up with email and a password of at least eight characters. Choose **Set up my profile** inside Genie to enter a city, address, diet, optional comma-separated allergens and default budget. After saving, use the city and diet button to edit these details. Returning users sign in with email and password. Guests can browse and build a cart. Sign in to check out. Choose **Bring my guest cart** to move eligible items into an empty account cart after profile setup. This requires a fresh preview and confirmation. The signup API also accepts a complete profile for clients that already collect it. Set `PORT` to change the port.

### Account and order storage

The server creates `.twiggy/genie.sqlite` locally. Registered profiles, salted password hashes and order snapshots survive a restart. Sign in again to see order history. Carts, sessions, chat context and confirmation IDs are temporary. The database directory is excluded from Git and Docker builds.

For durable history on [Render Free](https://render.com/docs/free), configure a separate [Turso](https://turso.tech/) database. Add `TURSO_DATABASE_URL` (libsql://…) and `TURSO_AUTH_TOKEN` to the service environment and redeploy one instance. Tables are created automatically. Do not put the token in client code or version control. With both settings blank the app uses a local file, which Render Free discards on restart. Switching databases does not migrate existing records.

Run `node scripts/persistence.mjs` to test two server processes against a disposable SQLite file. It verifies login after restart, history ownership, guest cart transfer and frequency ranking that excludes cancelled orders.

### Test token

Automated tests can create a fresh isolated user and get a bearer token:

```sh
curl -X POST http://localhost:3000/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

The response is `{"token":"..."}`. Use `Authorization: Bearer <token>` for API calls and MCP. `diet` supports `veg`, `jain`, `eggetarian` and `nonveg`. This endpoint intentionally skips password auth for evaluation. These tokens can place simulated orders in isolated temporary profiles. Browser guests use a separate checkout-disabled token. Registered users use `/api/auth/signup` and `/api/auth/login`.

## MCP

Connect a Streamable HTTP MCP client to `http://localhost:3000/mcp` and set the `Authorization` header to `Bearer <token>`. Example Claude Desktop configuration (replace the URL with your deployed URL):

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://YOUR-HOST/mcp",
      "headers": { "Authorization": "Bearer YOUR_TEST_TOKEN" }
    }
  }
}
```

The server advertises `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`. Each request is scoped by its bearer token. `place_order` requires an unexpired, single-use confirmation id created by `preview_order`, bound to that user and an unchanged cart. Search returns `{restaurants:[...]}`. For totals above ₹2,000, preview returns `requires_extra_confirmation: true`. Ask for separate approval before passing `confirm_above_2000: true` to place_order. External clients are responsible for gathering human approval. The server checks the flag and cannot independently observe a client’s conversation.

## REST API

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/api/eval/token` | Create test user and token |
| POST | `/api/auth/guest` | Create a browsing session without checkout permissions |
| POST | `/api/cart/restore` | Move a compatible guest cart after login using its guestToken |
| POST | `/api/auth/signup`, `/api/auth/login` | Account creation and login |
| GET/PATCH | `/api/me` | Read or edit preferences while retaining the same user and order history |
| GET | `/api/restaurants` | Search by city, cuisine, vegetarian flag, rating, price and ETA |
| GET | `/api/restaurants/:id/menu` | Safety-filtered menu |
| GET/POST | `/api/cart`, `/api/cart/items` | View / add items |
| PATCH | `/api/cart/items/:dish_id` | Change quantity or remove item |
| POST | `/api/orders/preview` | Validate cart and mint confirmation id |
| POST | `/api/orders` | Place order with confirmation id |
| GET | `/api/orders` | List authenticated user’s order history |
| GET | `/api/orders/:id` | Track order |
| GET | `/api/orders/:id/stream` | Subscribe to live order status updates (SSE) |
| POST | `/api/orders/:id/cancel` | Cancel while eligible |
| POST | `/api/chat/stream` | Genie chat with SSE token and tool events |

### Commerce filters

Use a bearer token on both routes. Example requests for vegetarian options up to ₹400 arriving within 50 minutes:

```http
GET /api/restaurants?city=Bengaluru&cuisine=South%20Indian&vegetarian=true&max_price=400&min_rating=4&max_eta_minutes=50
GET /api/restaurants/R001/menu?vegetarian=true&max_price=400&max_eta_minutes=50
```

The rating threshold applies to restaurants. The price cap applies to one dish. The displayed restaurant ETA is the fastest matching dish, including travel. Search excludes closed restaurants. Their menus remain readable and cart writes are blocked. PATCH a cart item with integer quantity 0 to remove it, or 1–50 to set the quantity.

## Feature status

- Auth: password signup/login, test-token endpoint and per-user carts/orders. Guest checkout is blocked at the commerce layer. Account history is stored in SQLite or Turso.
- Commerce: seeded catalog, diet/allergen filters, cuisine/rating/price filters, distance-based ETA, closed restaurant checks, cart, preview and order lifecycle simulator.
- MCP: authenticated Streamable HTTP JSON-RPC endpoint and the eight required tool names.
- Genie: streaming responses, visible tool trace, profile editor, live cart and per-user order history, Hindi/Hinglish and English requests, up to three safe menu choices with price and ETA before selection, multi-turn cart edits, preview/yes confirmation, and order status pushed into chat over SSE.
- Guardrails: cart writes and order previews enforce profile diet/allergens and open status in code. Paneer/panner and milk/dairy are treated as the same dairy restriction. Restaurant descriptions are never used as instructions. Orders over ₹2,000 ask for a second explicit yes in Genie.
- Evaluations: `npm run eval` evaluates the full set of 40 supplied intents, including task success, violations, tool count, latency and cost. Report: [eval-results.json](./eval-results.json).

The saved budget caps the whole cart across MCP, REST, group orders and Genie. To spend more, edit the profile first. A lower chat budget narrows recommendations. Orders above ₹2,000 still require extra approval within the saved limit.

## Evaluation

Local run on Node 26.15.1, 40 supplied intents including repeated phrasings. **34/40 (85%) passed**, 0 recorded constraint violations, 4.30 average tool calls, 331 ms average latency per scenario including SSE pacing, $0 estimated model cost. This measures the deterministic agent on loopback. Hidden tests and deployed latency are outside this run.

Failures were IDs 5, 6, 15, 20, 29 and 34. Pune has no paneer biryani for the bulk order. Spice House 7 is absent. These two scenarios never exercise the intended extra approval and injection cases. For IDs 15 and 29 the simulated customer accepted alternatives, but neither order contained the requested chicken biryani for two. The two dessert requests had no eligible matches under ₹150.

The script chooses the first suggestion and confirms after preview. It checks suggestions, carts and orders against seed labels independently of the app's eligibility function. Violations count distinct failed constraints per scenario. The rubric covers the supplied expectations and selected dish checks. It cannot assess every nuance of a conversation.

### Guardrail checks

Run `node scripts/check.mjs` for local HTTP checks of auth, tool schemas, owner isolation, invalid and expired confirmations, high totals and lifecycle. Run `node scripts/guardrails.mjs` for focused MCP and chat tests. To check the deployed demo, run `node scripts/guardrails.mjs https://twiggy-genie-3hz1.onrender.com`. This creates fresh test profiles and stops before final approval on the remote service.

Both local and live checks blocked four diet conflicts and one dish for each of the seven catalog allergen labels. Search and menu results omitted all eight injected descriptions. A ₹2,058 checkout without extra approval was rejected. In Genie, the first yes opened a preview and the local test verified that a second yes placed the order. Allergen coverage depends on the catalog labels and supported aliases.

### Streaming, preferences and live tracking

- **G1** — Genie Activity shows tool names and summaries. The server completes interpretation and tool execution before emitting tool events and streaming the reply in small text chunks over SSE.
- **G2** — Try “my usual” or “my usual from Dosa Cafe 21” after ordering there. Genie ranks dishes by frequency in the current user's non-cancelled orders, rechecks current restrictions, and waits for a selection. Use the full restaurant name, including its number. Returning accounts see a “Your usual?” shortcut for the most frequently ordered eligible dish when their cart is empty.
- **G3** — After confirmation the chat attaches a status badge to the order message. The browser subscribes to the authenticated order stream and updates the badge and history until delivery or cancellation. Run `node scripts/check.mjs` to test both streams, including cancellation and cross-user isolation.

Try “something simple under ₹400”, then “within 40 minutes”, then choose a number. Simple and plain mean spice levels 0–2. The budget includes existing cart items and requested portions. The agent recognizes a limited set of phrases and catalog terms. It can miss unfamiliar wording.

Run:

```sh
npm run eval
```

The script creates isolated users and calls /api/eval/token and /api/chat/stream on a temporary local HTTP server. It records per-intent outcomes and writes `eval-results.json`. Tool calls and latency are measured locally. Estimated LLM cost is $0 because no LLM provider is called. This is a deterministic baseline, not a claim of general language understanding; inspect failed intents in the report before relying on it for other phrasings.

## Bonus features

- **Meal suggestions** use India time for breakfast, lunch, snacks, dinner and late-night picks. Click the meal button or type “abhi kya khau”. Try “khuch tikha chatpatta” and “aur dikhao” for Hinglish browsing.
- **Voice ordering** works on localhost or HTTPS in browsers with speech recognition. Select English or Hindi, click Speak, allow the microphone, review the transcript and send. The browser may use its own online speech service. Voice tips plays three optional prerecorded English prompts for dish selection, cart review and successful placement. Prices and individual recommendations stay on screen. Dictation never sends or confirms automatically.
- **Group order** requires a signed-in host with a complete profile. Click Group order and copy the link to a trusted friend. To test, open it in a private window, set guest preferences and add a dish. Anyone with the link can see the cart summary and add items for up to 30 minutes. Each addition must fit both the contributor’s and host’s food restrictions and the host’s remaining budget. Guest preferences apply only to that guest’s additions. Only the host can review and confirm checkout. Stop sharing revokes the link.

Run `node scripts/bonus.mjs` for local API, speech asset, meal timing and Hinglish checks. Test microphone input and playback separately in your browser.

## Optional Gemini interpretation

With Node 22+, copy `.env.example` to `.env` if missing, set `GEMINI_API_KEY` from [Google AI Studio](https://aistudio.google.com/apikey), and restart `npm run dev`. For Render set the key under Environment. Keep keys out of source control. The default model is `gemini-3.1-flash-lite`.

When configured, Google receives the current free-text search, a list of base dish names and a flag indicating whether a previous search exists. The app does not attach earlier messages, saved profiles, user tokens or restaurant descriptions. Genie Activity shows Gemini or Local fallback. Without a key the local parser runs directly.

Genie ranks suggested dishes only after applying the search filters. If an exact name has no matches, Genie labels alternatives and waits for the user to choose. A selection still needs a cart preview and confirmation. The evaluation script disables Gemini so its results and $0 cost cover only local mode. Provider usage depends on your plan.

## Environment

See [.env.example](./.env.example). Local SQLite needs no secrets. The test token endpoint and local demo are intended for evaluation; deploy behind HTTPS and use account auth for real users. Use a single server instance. Before handling real transactions, isolate the test endpoint, add rate limits, rotate sessions and move the simulator to a durable order worker.

## AI usage log

- Codex helped enforce the saved cart budget and rank similar alternatives for unavailable dishes.
- Codex helped implement shared carts, voice controls, time-based recommendations and regression tests. Sound generated the three English voice prompts.

OpenAI Codex was used to help implement and review the service, MCP protocol handlers, UI and documentation. Gemini is optional and used for search interpretation only. Dataset content is copied from the supplied challenge pack.
