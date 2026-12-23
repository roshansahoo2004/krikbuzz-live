# Krikbuzz Live

AccioJob Full Stack Developer Round 2. The React scoreboard follows the persistent India vs Australia T20 simulator over native WebSockets. Express provides auth and history, PostgreSQL owns the delivery log and Redis carries change notifications and distributed auth limits. **All matches, players, events and statistics are simulated.** No external cricket feed is used. Predictions, chat, Groq and final visual polish are future work.

## Upgrading from Phase 2

Use Node 24.13 and npm 11. Stop any old development processes before installing. Phase 3 needs no schema change. Keep your existing backend/.env.

```powershell
docker compose --env-file backend/.env up -d --wait
npm.cmd ci
npm.cmd run db:deploy
npm.cmd run dev
```

Open http://localhost:5173. Watch the live indicator, sequence, score, recent balls and feed change. Switch between batting and bowling. In browser developer tools, inspect the /ws frames under Network. Select Offline for six seconds and then restore the network. Check that the browser reconnects from the previous sequence and applies the intervening balls. Compare the feed to the public history endpoint. Try a narrow viewport and keyboard tab navigation. See [the protocol](docs/API_CONTRACT.md) and [the technical walkthrough](docs/ARCHITECTURE.md).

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

With Google Chrome installed and ports 4000 and 5173 free, run `npm run build` then `node --env-file=backend/.env scripts/browser-check.mjs` from the root. Use local Compose and the default Vite endpoints. The Playwright check uses an accelerated simulator in its own temporary PostgreSQL schema. It verifies updates, mobile layout, the bowling table, offline recovery, the chase and a fresh cycle. Screenshots go to the ignored .local directory.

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

The third run disconnects 10 clients after three deliveries. After two further commits it reconnects them to the other instance. The script checks every expected payload against HTTP history and measures live messages separately from replay. A separate probe then stops the last writer and checks three more sequences on the survivor. See [measured results](docs/ARCHITECTURE.md).

For an existing deployment use a fresh shell without LOCAL. Configure HTTP_URL (origin), WS_URL (one or comma-separated full endpoints), MATCH_ID (demo), CLIENTS, DELIVERIES, TIMEOUT_MS and RECONNECT (number of clients, default zero). Use at least seven deliveries for reconnect tests. Remote mode uses the database event timestamp sampled inside the write transaction, so it includes remaining commit work. Synchronize hosts and set CLOCK_OFFSET_MS to client clock minus database clock if independently measured. Discard remote timing results if clocks drift. A negative sample fails the check. Counts and ordering are independent of wall clocks.

npm ci generates the Prisma client. After editing the schema use `npm run db:generate`. Create development migrations from backend with `npx prisma migrate dev --name descriptive_name` on a disposable development database with shadow database access. Inspect the SQL for custom checks and partial indexes before applying. Use `npm run db:deploy` for committed migrations. Keep the root effect and mysql2 overrides until the Prisma CLI pins patched versions. Recheck npm audit and Prisma commands when upgrading.

The production build emits backend/dist and frontend/dist. Run `npm start -w backend` after building. Serve frontend/dist with a static HTTP server and route /api to Express. In containers, inject runtime configuration and use service hostnames with internal ports instead of loopback. Keep migrations as a separate release step. Compose starts only data services. Use TLS and configure trusted proxy addresses for the deployed topology before relying on forwarded IPs.

## Project references

- [API contract](docs/API_CONTRACT.md)
- [Architecture and transaction design](docs/ARCHITECTURE.md)
- [Four-day plan](docs/IMPLEMENTATION_PLAN.md)
- [Development conventions](AGENTS.md)
