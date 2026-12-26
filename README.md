# Krikbuzz Live

**Live Application:** <https://krikbuzz-matchcentre.duckdns.org>

**Krikbuzz Live** · A real-time, full-stack T20 cricket match centre featuring simulated India–Australia matches, live scoreboards, ball-by-ball AI commentary, over predictions, leaderboards, interactive fan chat, and AI-powered match insights. Built with a focus on reliable WebSocket communication, persistent match history, fault tolerance, and scalable architecture.

**Simulated cricket match featuring real player names. Scores, events and performances are computer-generated. Not an official live broadcast.** The fixed teams draw inspiration from the 2024 T20 World Cup squads.

[Evaluator walkthrough](docs/EVALUATOR_GUIDE.md) · [Scaling to 100,000 fans](docs/SCALABILITY.md)

[Requirement matrix](docs/TRACEABILITY.md) · [Final verification](docs/VERIFICATION.md) · [API](docs/API_CONTRACT.md) · [Architecture](docs/ARCHITECTURE.md) · [Deployment](docs/DEPLOYMENT.md)

[![Desktop match centre with a simulated India innings, current pair, recent deliveries and predictions](docs/screenshots/desktop-dark.png)](docs/screenshots/desktop-dark.png)

[View the mobile layout](docs/screenshots/mobile-light.png) · Both screenshots come from a local Chrome run at different points in the simulation.

## What to try

1. Open **Live Matches**. The permanent `demo` simulation schedules a delivery every two seconds. Follow the active pair, extras, chase and over reports. Compare both XIs in **Scorecard** and review the charts in **Match Statistics**.
2. Switch to **Highlights**. A verified local description appears immediately. A validated model composition may replace it in place. Source labels distinguish the two.
3. Sign up in **Predictions**. Pick 0–5, 6–10 or 11+ for the eligible over. The first attempt locks that over, including a wide. Exact, adjacent and other picks earn 10, 3 and 0 points. Watch settlement and the cycle leaderboard.
4. In **Fan Zone**, ask “Who is the top scorer?” or try voice input in a supported browser. Approved fan messages appear in real time. Sending requires both login and an available moderator.
5. Try wicket alerts on a secure origin. Install where supported or reload offline after syncing a public scorecard. The saved score shows its age. Reconnect to recover missed deliveries.

## Run locally

Use Node 24 LTS, npm 11, Docker Compose v2 and a fresh checkout. Run from the repository root. On Windows, `npm.cmd` works even when PowerShell blocks `npm.ps1`.

```powershell
if (!(Test-Path backend/.env)) { node scripts/local-env.mjs }
npm.cmd ci
docker compose --env-file backend/.env up -d --wait
npm.cmd run db:deploy
$env:AI_ENABLED="false"
npm.cmd run dev
```

Visit [the app](http://localhost:5173) and [API health](http://localhost:4000/api/health). Use Ctrl+C to stop Node, then `docker compose --env-file backend/.env stop`. Reuse the existing passwords with existing volumes. The setup script creates random secrets once. Never publish the generated file.

- **AI and chat** — default quick start above spends no inference quota. Without a moderator, chat fails closed with 503. Local scores, detailed commentary and deterministic questions still work. To enable inference, configure an unbilled Groq or Gemini project in `backend/.env`, set `AI_ENABLED=true`, clear the shell override with `Remove-Item Env:AI_ENABLED` and restart. OpenRouter is optional and cannot moderate. Workers consume quota automatically. Free quotas cannot cover every ball.
- **Access** — public score APIs and sockets remain open. The browser prompts after a shared 120-second preview. A fan can register directly. For a separate admin supply `ADMIN_EMAIL`, `ADMIN_NAME` and a unique `ADMIN_PASSWORD` to `npm.cmd run db:admin` only. No default account is included.
- **Optional settings** — see [backend variables](backend/.env.example), [public build variables](frontend/.env.example) and [development notes](docs/DEVELOPMENT.md) for VAPID, hosted development services, browser checks and provider tests. Only the production frontend build installs the service worker.

## How it works

React 19, Vite and Tailwind CSS 4 share cricket logic with an Express 5 and TypeScript backend. Prisma writes to PostgreSQL 16 under a shared match lock. Redis 7 distributes wakeups and enforces rate limits. A native `ws` connection replays durable deliveries in order before following live events. AI and push jobs run outside delivery transactions.

| Entry point                                                                  | Purpose                                                                    |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `GET /api/health` and `GET /api/ready`                                       | Exact liveness contract and separate dependency readiness                  |
| `POST /api/auth/signup` and `POST /api/auth/login`                           | Return a one-hour bearer token and public account fields                   |
| `GET /api/matches` and `GET /api/matches/demo/balls?since=0`                 | Authoritative snapshot and incremental history                             |
| `/ws?matchId=demo&since=0`                                                   | Public ball stream. Use the last applied integer instead of zero to resume |
| `POST /api/matches/demo/simulate`                                            | Admin-only delivery                                                        |
| `POST /api/matches/demo/predictions` and `GET /api/matches/demo/leaderboard` | Submit and rank picks                                                      |
| `POST /api/matches/demo/chat` and `POST /api/matches/demo/ask`               | Moderated chat and grounded answers                                        |

## Verify and deploy

Run these checks against local development services only. Tests need schema creation and dedicated Redis subscriber controls.

```powershell
npm.cmd test
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run format:check
npm.cmd run build
npm.cmd audit
git diff --check
node --env-file=backend/.env scripts/outage-load.mjs --baseline
node --env-file=backend/.env scripts/outage-load.mjs
node scripts/container-check.mjs
```

The [verification report](docs/VERIFICATION.md) covers 283 tests, local browser checks and four local 50-client runs. The isolated Docker check builds the production images and exercises HTTPS and WSS. See the [deployment runbook](docs/DEPLOYMENT.md) for release steps and capacity estimates.

[Implementation plan](docs/IMPLEMENTATION_PLAN.md) · [Engineering rules](AGENTS.md). No redistribution license is included. Review licensing and repository visibility with the author before publication.
