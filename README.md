# Krikbuzz Live

AccioJob Full Stack Developer Round 2. Phase 1 includes a React/Vite/Tailwind health screen, Express authentication, PostgreSQL migrations and a Redis-backed auth limit. Scores, simulator, WebSockets, predictions, chat and Groq are scheduled for later phases.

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

Tests require a migrated development PostgreSQL database and Redis. Use isolated development credentials. Supertest exercises Express with real services, temporary random accounts and expiring Redis keys. The test-only admin route is absent from the application. Avoid running the suite against production.

npm ci generates the Prisma client. After editing the schema use `npm run db:generate`. Create development migrations from backend with `npx prisma migrate dev --name descriptive_name` on a disposable development database with shadow database access. Inspect the SQL for custom checks and partial indexes before applying. Use `npm run db:deploy` for committed migrations. Keep the root effect and mysql2 overrides until the Prisma CLI pins patched versions. Recheck npm audit and Prisma commands when upgrading.

The production build emits backend/dist and frontend/dist. Run `npm start -w backend` after building. Serve frontend/dist with a static HTTP server and route /api to Express. In containers, inject runtime configuration and use service hostnames with internal ports instead of loopback. Keep migrations as a separate release step. Compose starts only data services. Use TLS and configure trusted proxy addresses for the deployed topology before relying on forwarded IPs.

## Project references

- [API contract](docs/API_CONTRACT.md)
- [Architecture and transaction design](docs/ARCHITECTURE.md)
- [Four-day plan](docs/IMPLEMENTATION_PLAN.md)
- [Development conventions](AGENTS.md)
