# Krikbuzz Live

AccioJob Full Stack Developer Round 2. Phases 1 and 2 include a React/Vite/Tailwind health screen, Express authentication, PostgreSQL migrations, a Redis-backed auth limit and the persistent India vs Australia T20 simulator. **All matches, players, events and statistics are simulated.** No external cricket feed is used. Live WebSockets, predictions, chat, Groq and the full match UI are future work.

## Upgrading from Phase 1

Start the existing data services, apply migration 0002 and regenerate the client. Keep your existing backend/.env and volume.

```powershell
docker compose --env-file backend/.env up -d --wait
npm.cmd run db:deploy
npm.cmd run db:generate
npm.cmd run dev
```

The backend opens or resumes demo automatically. The shared delivery interval defaults to 2000 ms. Set SIMULATOR_INTERVAL_MS in backend/.env for testing (50–2500 ms, same value on all replicas). Wait for the listening log. The health screen retries up to five times during startup. If it reports failure, inspect the PostgreSQL, Redis and demo startup logs and check port 4000.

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

Tests require a migrated development PostgreSQL database and Redis. Use isolated development credentials. Supertest exercises Express with real services, temporary random accounts and expiring Redis keys. The match suite creates, migrates and removes its own random PostgreSQL schema and requires schema creation privileges. It never resets the development match. The test-only admin route is absent from the application. Avoid running the suite against production.

npm ci generates the Prisma client. After editing the schema use `npm run db:generate`. Create development migrations from backend with `npx prisma migrate dev --name descriptive_name` on a disposable development database with shadow database access. Inspect the SQL for custom checks and partial indexes before applying. Use `npm run db:deploy` for committed migrations. Keep the root effect and mysql2 overrides until the Prisma CLI pins patched versions. Recheck npm audit and Prisma commands when upgrading.

The production build emits backend/dist and frontend/dist. Run `npm start -w backend` after building. Serve frontend/dist with a static HTTP server and route /api to Express. In containers, inject runtime configuration and use service hostnames with internal ports instead of loopback. Keep migrations as a separate release step. Compose starts only data services. Use TLS and configure trusted proxy addresses for the deployed topology before relying on forwarded IPs.

## Project references

- [API contract](docs/API_CONTRACT.md)
- [Architecture and transaction design](docs/ARCHITECTURE.md)
- [Four-day plan](docs/IMPLEMENTATION_PLAN.md)
- [Development conventions](AGENTS.md)
