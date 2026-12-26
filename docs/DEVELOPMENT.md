# Development guide and phase notes

Use the [current quick start](../README.md) and [production runbook](DEPLOYMENT.md) for the final release. Historical measurements and earlier phase defaults below describe their respective checkpoints. Run commands from the repository root.

AccioJob Full Stack Developer Round 2. React follows the persistent India vs Australia T20 simulator over native WebSockets. Express provides authentication, predictions, rankings, chat and grounded questions. PostgreSQL owns the delivery log, scoring, approved messages and AI jobs. Redis carries notifications and distributed limits. **Simulated cricket match featuring real player names. Scores, events and performances are computer-generated. Not an official live broadcast.**

## Phase 7 refinement · Commentary and inference

Each new delivery carries locally simulated details, including line, length, stroke and outcome. **Simulated commentary** is immediate. **AI commentary** means a model composed the line from verified clause choices and the job committed. Open Highlights for boundaries, wickets and milestones. Full over reports require the innings history. Historic rows without detail keep their original facts. No database migration or new package is required.

Use the server-only settings in [backend/.env.example](../backend/.env.example). Keep your current backend/.env and add only missing values. The defaults use Groq GPT-OSS, Gemini 3.1 Flash-Lite and OpenRouter's free router. The app starts without any of these keys. Never use a VITE_ prefix.

```dotenv
AI_ENABLED=true
AI_FREE_ONLY=true
AI_PROVIDER_ORDER=groq,gemini,openrouter
AI_TIMEOUT_MS=8000
AI_MAX_CONCURRENCY=2
GROQ_API_KEY=
GROQ_COMMENTARY_MODEL=openai/gpt-oss-20b
GROQ_MODERATION_MODEL=openai/gpt-oss-safeguard-20b
GROQ_ASK_MODEL=openai/gpt-oss-120b
GROQ_SUMMARY_MODEL=openai/gpt-oss-120b
GEMINI_API_KEY=
GEMINI_COMMENTARY_MODEL=gemini-3.1-flash-lite
GEMINI_ASK_MODEL=gemini-3.1-flash-lite
GEMINI_SUMMARY_MODEL=gemini-3.1-flash-lite
GEMINI_MODERATION_MODEL=gemini-3.1-flash-lite
OPENROUTER_API_KEY=
OPENROUTER_MODEL=openrouter/free
```

Optionally set AI_COMMENTARY_ORDER, AI_MODERATION_ORDER, AI_ASK_ORDER or AI_SUMMARY_ORDER to comma-separated eligible providers. For example, use AI_ASK_ORDER=groq,gemini to keep questions away from the free router. OpenRouter never moderates. Gemini currently admits only the reviewed model above. OpenRouter also accepts an explicit vendor/model:free. Verify that any pinned model supports the task. No paid mode, alternate accounts or local model downloads are included.

**Check billing first.** Use unbilled Groq and Google projects. The app limits eligible models, but cannot tell whether your Google or Groq project has billing enabled. Check [Google pricing](https://ai.google.dev/gemini-api/docs/pricing), [your project limits](https://aistudio.google.com/rate-limit), [Groq limits](https://console.groq.com/docs/rate-limits) and [OpenRouter free limits](https://openrouter.ai/pricing). Free services may process or retain submitted data. The [architecture notes](ARCHITECTURE.md#commentary-and-provider-routing) describe privacy, timeouts, quota assumptions, measured results and coverage. All replicas must use the same Redis database.

For a local preview follow the startup steps below. Leave AI_ENABLED=false for development without external calls. To enable configured inference in a new terminal, omit that override. With inference enabled the worker processes live and pending deliveries automatically. At the default cadence the local budgets cover at most 1,320 of 43,200 deliveries per day before other work. The simulator continues with detailed local commentary.

Run after building from the root. The first check uses isolated Chrome on port 4173 and the second uses controlled outages on ports 4100 and 4101. Stop other previews on those ports first.

```powershell
$env:COMMENTARY_FLOW="1"
node --env-file=backend/.env scripts/browser-check.mjs
Remove-Item Env:COMMENTARY_FLOW
node --env-file=backend/.env scripts/outage-load.mjs
```

**Opt-in live test** with AI enabled, at least three stored deliveries and a completed innings. Run `node --env-file=backend/.env scripts/providers-live.mjs`. It uses up to five calls per configured Groq or Gemini provider and three on OpenRouter, one per eligible stage. Optional arguments restrict it to one provider and stage, for example `node --env-file=backend/.env scripts/providers-live.mjs gemini commentary`. The script shares reservations, temporarily holds background admissions and never writes test answers to the ledger.

## Phase 7 · Install, save scores and follow wickets

From the repository root, with the existing backend/.env and local PostgreSQL and Redis, run the following in PowerShell. Leave the key-generation step out if alerts are unnecessary or keys already exist. Replace the sample contact with an address you control.

```powershell
docker compose --env-file backend/.env up -d --wait
npm.cmd ci
npm.cmd run db:generate
npm.cmd run db:deploy
node scripts/vapid.mjs mailto:you@example.com
npm.cmd run build
$env:AI_ENABLED="false"
$env:CORS_ORIGINS="http://localhost:4173,http://localhost:5173"
npm.cmd start -w backend
```

Start the production preview in a second PowerShell window at the repository root.

```powershell
npm.cmd exec -w frontend -- vite preview --host localhost --port 4173 --strictPort
```

Open http://localhost:4173. Vite preview proxies /api and /ws to port 4000. Use `npm.cmd run dev` on the usual development ports for editing. The service worker only registers in a production build. Keep preview and development on separate origins. Vite preview is for local testing. Deploy the built frontend at the origin root over HTTPS, route /api and /ws to the server with upgrade support, allow the frontend origin and serve /sw.js with JavaScript content type and revalidation. Use WSS for secure pages.

The generator creates **backend/.env.vapid** once with exclusive file creation and never prints keys. Keep this ignored file private. Supply **VAPID_PUBLIC_KEY**, **VAPID_PRIVATE_KEY** and **VAPID_SUBJECT** (a mailto contact or HTTPS URL) via secure backend configuration on every replica. Nonempty environment values take priority over that local file. Use a single stable key pair. Changing it can require unsubscribing and enabling alerts again. Never put a private key in VITE_ variables. Without keys all features except push delivery and registration remain available. Turning AI off prevents Groq usage, leaves deterministic statistics available and closes chat submission when moderation cannot run.

1. Open the header bell for **Install app**. Use the browser prompt when offered. On iOS/iPadOS use Safari → Share → Add to Home Screen. [WebKit documents Home Screen push support from 16.4](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). Support depends on browser, OS, permissions and user settings.
2. Sign in, open the bell, choose the batting team whose dismissals to follow and explicitly enable notifications. Use **Send test notification**. Check OS settings if notifications are hidden. Disable alerts before moving off a shared device. The server supports approved Google FCM, Mozilla and Apple Web Push endpoint formats.
3. Wait for a live score, open Scorecard, disconnect and reload. Inspect both team tabs, the saved timestamp and Match Statistics. Reconnect and watch the sequence catch up. Offline access requires an initial complete sync and a valid session or unexpired guest preview. The browser may evict saved data.
4. Open Fan Zone → Ask the Match. Tap the microphone, review the English (India) transcript, edit and press Ask. Use Read aloud or Stop speaking for a verified response. The app stores no audio. [Browser recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) can send speech to a provider and need an internet connection. Typed questions remain available online without speech support.

### Phase 7 checks

Run these after the production build. The PWA check uses a fresh Chrome profile, test permissions and ephemeral VAPID keys. It attempts **real browser push** with a disposable account, and uses controlled speech APIs. The outage test redirects push and Groq calls to stalled test transports. Both use isolated schemas. Run the browser modes separately with other flow variables unset.

```powershell
$env:PWA_FLOW="1"
node --env-file=backend/.env scripts/browser-check.mjs
Remove-Item Env:PWA_FLOW
node --env-file=backend/.env scripts/outage-load.mjs
```

The existing free Groq quota still cannot sustain continuous commentary. See [Phase 7 architecture](ARCHITECTURE.md#phase-7) and the [push routes](API_CONTRACT.md#phase-7-web-push).

## Phase 6 match centre

The six navigation links open real views without replacing the match subscription. The live page includes a score, recent attempts, partnerships, commentary, predictions and an over chart. Use **Full scorecard** to select either team at any time. While India bats, Australia’s tab shows its Playing XI, roles and live bowling figures. The XI changes to the batting card when the chase begins. Your team selection survives live updates and reconnects. Use **Match Statistics** to compare both teams and **Fan Zone** for chat, questions and recaps. The profile menu contains Log out. Choose System, Light or Dark from the theme menu.

India and Australia use fixed historical selections inspired by the 2024 T20 World Cup squads. These selections do not represent current official playing XIs. See [the shared roster](../backend/src/roster.ts) for batting order, roles and bowling eligibility. The browser maps stable IDs to display names only in cricket content. Older commentary is paged within the current cycle. Scroll inside the timeline to hold your place and use **Latest** to resume following. A dashed bar or hollow point indicates an unfinished over. Expand **View over data** for a table.

For local UI work without background Groq requests, start PostgreSQL and Redis, set `$env:AI_ENABLED="false"` in PowerShell and run `npm.cmd run dev`. Leave the variable unset to use your existing backend configuration. Public scores and standard statistical questions still work when AI is disabled. Sending chat requires successful moderation.

After building, run the responsive Chrome check in a new PowerShell session with local Compose services already running.

```powershell
$env:UI_FLOW="1"
node --env-file=backend/.env scripts/browser-check.mjs
Remove-Item Env:UI_FLOW
```

This uses ports 4201 and 5201, an isolated schema and no provider requests. It writes desktop and mobile light and dark captures plus scorecard and statistics images under ignored `.local/`. The other browser modes below use 4199 and 5199. Run one mode per process. See [verification results](ARCHITECTURE.md#phase-6-match-centre).

## Phase 5 setup (original Groq-only configuration)

Keep your existing ignored backend/.env. Add the following server settings once. Create a key in the [Groq console](https://console.groq.com/keys) and fill in the blank locally. Never use a VITE_ variable for it.

```dotenv
GROQ_API_KEY=
GROQ_COMMENTARY_MODEL=openai/gpt-oss-20b
GROQ_MODERATION_MODEL=openai/gpt-oss-safeguard-20b
GROQ_ASK_MODEL=openai/gpt-oss-120b
GROQ_SUMMARY_MODEL=openai/gpt-oss-120b
AI_ENABLED=true
AI_TIMEOUT_MS=8000
AI_MAX_CONCURRENCY=2
```

From the project root with dependencies installed, apply the additive migration and start both applications.

```powershell
docker compose --env-file backend/.env up -d --wait
npm.cmd run db:generate
npm.cmd run db:deploy
npm.cmd run dev
```

Open http://localhost:5173 in two windows. Open Fan Zone and ask for the current score and check the displayed overs. A question about tomorrow's winner should receive a refusal. Log in to chat and send a message. Check it appears once in both windows and after refresh. Use the controlled community flow below to test the sixth attempt and retry timing without using real quota. Look for an in-place change from **Score data** to **AI** and a three-item summary when an innings ends.

With AI disabled or no configured provider, standard questions still work, chat fails closed, and new delivery and innings jobs wait in PostgreSQL. A key enables continuous requests including any backlog. Check [account limits](https://console.groq.com/settings/limits) and billing first. Set AI_ENABLED=false on every replica to pause inference. The free allowance cannot cover continuous commentary. See the [worker design and cost discussion](ARCHITECTURE.md#phase-5-chat-and-grounded-ai).

### Phase 5 verification

Use local Compose, Node 24 and Chrome. Ordinary tests use controlled inference. The isolated browser check uses ports 4199 and 5199, accelerated simulation and a test-only HTTP double. The outage check uses compiled servers, ports 4100 and 4101, the normal schedule and stalled requests. Neither sends data to Groq.

```powershell
npm.cmd run build
npm.cmd test
$env:COMMUNITY_FLOW='1'
node --env-file=backend/.env scripts/browser-check.mjs
Remove-Item Env:COMMUNITY_FLOW
node --env-file=backend/.env scripts/outage-load.mjs
```

For **opt-in live verification**, apply migrations, regenerate Prisma, build, and wait for one completed innings. Run `node --env-file=backend/.env scripts/groq-live.mjs`. Optional GROQ_CHECK_END_SEQ selects the last of three stored deliveries for comparison. The question still uses a current snapshot. The script shares Redis reservations with the backend, pauses new background admissions during the check and uses at most seven real completions. It reports model availability, each stage, token usage and cooldown timing independently. A failed stage produces a nonzero exit even when later checks pass. Verification never stores the test answers or chat messages.

Use the same Redis service for every process sharing the Groq organization. The conservative free-plan limits in backend/src/quota.ts protect interactive calls. OpenAI GPT-OSS Safeguard has a separate moderation budget. Provider exhaustion can still cause HTTP 503. The simulator keeps advancing, preserving overflow on each ball with deterministic commentary. See [live measurements](ARCHITECTURE.md#groq-reliability-check).

## Phase 4 fan competition

New guests get 120 seconds to explore the scoreboard, feed, statistics and standings. The preview starts when the first match snapshot is ready. Refreshing or opening another tab on the same origin uses the original deadline.

1. Choose **Sign up** and enter a full name (shown publicly), email and matching passwords. Signup signs you in as a fan. **Log in** and the guest prediction prompt open the same dialog. Before expiry you can dismiss it with Escape or Close. After expiry the dialog opens on **Sign up** and requires authentication. The live score keeps updating behind it.
2. Pick 0–5, 6–10 or 11+ runs for the displayed innings and over. Submit once. If the window moves, review the new target and pick again. The server locks the over on its first attempt, including a wide or no-ball.
3. Watch **My Predictions** and the leaderboard. An exact prediction earns 10 points, either adjacent range earns 3 and the other range earns 0. A started final over settles even if shortened. A pick for an unplayed over becomes void. Standings restart each cycle. Use the cycle selector to review the preceding cycle.
4. Toggle Offline in browser developer tools and reconnect. Verify that the score catches up and personal history and rankings refresh. Logout, token expiry or a rejected session clears private state and requires another login without restarting the preview.

The preview is a browser engagement feature. Clearing site storage or using another browser can reset it. With localStorage blocked, the deadline lasts only in that document. Public assessment APIs and the WebSocket stay open to guests. Protected actions still require server authorization.

The one-hour bearer token and minimal profile live in sessionStorage when available. Use HTTPS in deployment, keep untrusted scripts off the origin, and never share session storage, credentials or authorization headers. See [API examples](API_CONTRACT.md) and [concurrency design, tradeoffs and measured results](ARCHITECTURE.md).

For the complete browser flow use Chrome, local Compose and free ports 4199 and 5199. This command uses a temporary PostgreSQL schema with normal two-second simulation timing. The test signs up a unique fan, checks login, reload, prediction, settlement, reconnect and logout. It consumes two authentication requests from the shared Redis rate limit.

```powershell
npm.cmd run build
$env:FAN_FLOW = '1'
node --env-file=backend/.env scripts/browser-check.mjs
Remove-Item Env:FAN_FLOW
```

To check the actual two-minute deadline, reloads, two tabs, focus, credential errors and session recovery, run the following after building. This separate Chrome check uses the same ports and three authentication requests.

```powershell
$env:PREVIEW_FLOW = '1'
node --env-file=backend/.env scripts/browser-check.mjs
Remove-Item Env:PREVIEW_FLOW
```

## Upgrading from Phase 2

Use Node 24.13 and npm 11. Stop any old development processes before installing. Phase 3 needs no schema change. Keep your existing backend/.env.

```powershell
docker compose --env-file backend/.env up -d --wait
npm.cmd ci
npm.cmd run db:deploy
npm.cmd run dev
```

Open http://localhost:5173. Watch the live indicator, sequence, score, recent balls and feed change. Open Scorecard to view the batting and bowling tables. In browser developer tools, inspect the /ws frames under Network. Select Offline for six seconds and then restore the network. Check that the browser reconnects from the previous sequence and applies the intervening balls. Compare the feed to the public history endpoint. Try a narrow viewport and keyboard tab navigation. See [the protocol](API_CONTRACT.md) and [the technical walkthrough](ARCHITECTURE.md).

Vite proxies /api and /ws to port 4000. Use the exact frontend origin configured in backend CORS_ORIGINS. For production serve frontend/dist over HTTPS, forward /api and /ws to the same backend pool with HTTP/1.1 Upgrade and Connection headers, and configure an idle timeout above the heartbeat interval (e.g. 60 seconds). For separate hosts set VITE_API_URL to an origin without trailing slash and VITE_WS_URL to the full wss://host/ws endpoint before building. See frontend/.env.example. Set CORS_ORIGINS to the production page origin. These frontend values are public.

## Upgrading from Phase 1

Start the existing data services, apply migration 0002 and regenerate the client. Keep your existing backend/.env and volume.

```powershell
docker compose --env-file backend/.env up -d --wait
npm.cmd run db:deploy
npm.cmd run db:generate
npm.cmd run dev
```

The backend opens or resumes demo automatically. The shared delivery interval defaults to 2000 ms. Set SIMULATOR_INTERVAL_MS in backend/.env for testing (50–2500 ms, same value on all replicas). Wait for the listening log. The scoreboard retries with backoff and shows an error after five failures. Check PostgreSQL, Redis, demo startup logs and port 4000.

```powershell
$base = 'http://localhost:4000/api'
Invoke-RestMethod "$base/health"
$match = (Invoke-RestMethod "$base/matches").matches[0]
$match.scoreboard
Start-Sleep -Seconds 5
(Invoke-RestMethod "$base/matches/demo/balls?since=$($match.lastSeq)").balls
# Use an existing seeded admin for the next commands.
$credential = Get-Credential -Message 'Enter the admin email and password'
$body = @{email=$credential.UserName; password=$credential.GetNetworkCredential().Password} | ConvertTo-Json
$auth = Invoke-RestMethod "$base/auth/login" -Method Post -ContentType 'application/json' -Body $body
Invoke-RestMethod "$base/matches/demo/simulate" -Method Post -Headers @{Authorization="Bearer $($auth.token)"}
```

Restart npm run dev and repeat the cursor request to verify continuity. History grows continuously. Prefer an incremental cursor over downloading all deliveries. See the API contract for examples.

## Local setup

Use Node 24.13 or a compatible release in package.json and npm 11. Run commands from the repository root. On Windows PowerShell use npm.cmd if npm.ps1 is blocked. Start Docker Desktop if available.

For a fresh checkout run the following once. Skip the first command if backend/.env already exists. The generator refuses to overwrite an existing file. It creates independent random passwords and a JWT key in the ignored backend/.env file. Keep the PostgreSQL password consistent with the existing data volume.

```sh
node scripts/local-env.mjs
npm ci
docker compose --env-file backend/.env up -d --wait
npm run db:deploy
npm run dev
```

Visit http://localhost:5173 and http://localhost:4000/api/health. Vite proxies /api to port 4000. Update frontend/vite.config.ts if changing PORT. The default CORS_ORIGINS allows http://localhost:5173. Use a comma-separated list of exact origins without paths or trailing slashes.

Stop development with Ctrl+C. Stop the local services with `docker compose --env-file backend/.env stop`. The local PostgreSQL 16 and Redis 7 ports are loopback-only, 55432 and 56379. Restart with the same Compose up command. PostgreSQL uses a named volume.

## Hosted services without Docker

1. Provision a development PostgreSQL database with a role that can apply migrations, and a Redis instance supporting TCP, authentication and Lua scripts. A REST-only Redis endpoint will not work.
2. Run `node scripts/local-env.mjs` once on a fresh checkout. Edit backend/.env. Replace DATABASE_URL with the direct PostgreSQL connection URI from your provider and REDIS_URL with its rediss:// URI including the user and password. Use the provider's verified TLS settings and CA if needed. Encode special characters in URI credentials. POSTGRES_PASSWORD and REDIS_PASSWORD are only used by Compose.
3. Run `npm ci`, `npm run db:deploy`, then `npm run dev`. No Groq key is needed in Phase 1.

Alternatively copy backend/.env.example to backend/.env, fill the connection settings and set JWT_SECRET from 32 or more random bytes. Never put secrets in frontend variables or source control.

## Admin creation

Supply ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD via the seed process environment or temporarily in the ignored backend/.env. Use an unused address and a unique randomly generated password of at least 16 characters and at most 72 UTF-8 bytes. Run `npm run db:admin` once and remove the seed settings immediately. Store the credentials in a password manager. Existing accounts are never changed. No default admin is installed.

## Verification and builds

```sh
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
npm audit
```

Tests require a migrated development PostgreSQL database and Redis. Use isolated development credentials. Supertest exercises Express with real services, temporary random accounts and expiring Redis keys. Match and hub tests create and remove private random schemas and need schema creation privileges. The Redis interruption test uses CLIENT LIST and CLIENT KILL against its own uniquely named subscriber. Use local Compose for these tests. The test-only admin route is absent from the application. Avoid running the suite against production.

## Browser check

With Google Chrome installed and ports 4201 and 5201 free, run `npm run build` then `node --env-file=backend/.env scripts/browser-check.mjs` from the root. Use local Compose. The Playwright check uses an accelerated simulator in its own temporary PostgreSQL schema. It verifies updates, mobile layout, the bowling table, offline recovery, the chase and a fresh cycle. Screenshots go to the ignored .local directory.

## WebSocket load checks

Run from a fresh PowerShell session with Docker services running, ports 4000 and 4001 free and no other simulator using this database. Local mode starts and stops the compiled servers and measures post-commit latency on one host. It appends normal simulated history. The default is 50 clients and 10 deliveries per run.

```powershell
npm.cmd run build
$env:LOCAL = '1'
npm.cmd run load
$env:WS_URL = 'ws://127.0.0.1:4000/ws,ws://127.0.0.1:4001/ws'
npm.cmd run load
$env:RECONNECT = '10'
$env:FAILOVER = '1'
npm.cmd run load
```

The third run disconnects 10 clients after three deliveries. After two further commits it reconnects them to the other instance. The script checks every expected payload against HTTP history and measures live messages separately from replay. A separate probe then stops the last writer and checks three more sequences on the survivor. See [measured results](ARCHITECTURE.md).

For an existing deployment use a fresh shell without LOCAL. Configure HTTP_URL (origin), WS_URL (one or comma-separated full endpoints), MATCH_ID (demo), CLIENTS, DELIVERIES, TIMEOUT_MS and RECONNECT (number of clients, default zero). Use at least seven deliveries for reconnect tests. Remote mode uses the database event timestamp sampled inside the write transaction, so it includes remaining commit work. Synchronize hosts and set CLOCK_OFFSET_MS to client clock minus database clock if independently measured. Discard remote timing results if clocks drift. A negative sample fails the check. Counts and ordering are independent of wall clocks.

npm ci generates the Prisma client. After editing the schema use `npm run db:generate`. Create development migrations from backend with `npx prisma migrate dev --name descriptive_name` on a disposable development database with shadow database access. Inspect the SQL for custom checks and partial indexes before applying. Use `npm run db:deploy` for committed migrations. Keep the root effect and mysql2 overrides until the Prisma CLI pins patched versions. Recheck npm audit and Prisma commands when upgrading.

The production build emits backend/dist and frontend/dist. Run `npm start -w backend` after building. Serve frontend/dist with a static HTTP server and route /api to Express. In containers, inject runtime configuration and use service hostnames with internal ports instead of loopback. Keep migrations as a separate release step. Compose starts only data services. Use TLS and configure trusted proxy addresses for the deployed topology before relying on forwarded IPs.

## Project references

- [API contract](API_CONTRACT.md)
- [Architecture and transaction design](ARCHITECTURE.md)
- [Four-day plan](IMPLEMENTATION_PLAN.md)
- [Development conventions](../AGENTS.md)
