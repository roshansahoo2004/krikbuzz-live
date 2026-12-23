# Krikbuzz Live development rules

AccioJob Full Stack Round 2, four-day assessment. Stay within the requested phase. Phases 1–4 cover foundations, authentication, simulation, WebSockets, the scoreboard, predictions and rankings. Preserve [the API contract](docs/API_CONTRACT.md), [architecture](docs/ARCHITECTURE.md) and [plan](docs/IMPLEMENTATION_PLAN.md). Update those documents with decisions as features land.

- Phase 5 adds moderated chat and grounded AI. Keep server-only Groq credentials out of logs and Vite. Run controlled tests by default. Live checks consume quota and are opt-in. Moderate before insertion and fail closed. Create jobs in the ball transaction and run inference outside it. Never accept model-supplied SQL, raw commentary or numerical answers. Preserve the guest preview and updates=1 opt-in.
- Take the Match lock before prediction writes. Settle only PENDING picks in the delivery transaction. Keep public competition invalidations separate from ball sequences. Never send bearer tokens or private history through public sockets.

- Keep demo explicitly simulated. Use the pure cricket reducer and the shared transactional writer for every delivery. Preserve match-wide sequence numbers and all historical cycles. Never start background timers in the Express app factory.
- Keep the shared PostgreSQL deadline check under the match lock. Publish only after commit. Keep ballView identical for HTTP and WebSockets and reconcile against durable history. Use the single ordered drain per peer. Keep cricket.ts browser-safe because both the server and scoreboard import the reducer.

- Use npm workspaces, strict TypeScript and ESM. Keep backend imports compatible with compiled Node (.js extensions). Use React, Vite and Tailwind for mobile-first accessible interfaces.
- Validate boundary input and environment with Zod. Never expose secrets, password hashes or raw exceptions. Keep real env files ignored. Signup is FAN only. Guard admin actions with verified JWT and current database role.
- Use PostgreSQL via Prisma. Commit reviewed SQL migrations with schema changes, preserve manual CHECK constraints and partial indexes, and regenerate the client. Ask before destructive operations. Keep unrelated files intact.
- Use native ws, never Socket.IO. Keep a single authoritative simulator and durable ordered replay. Redis provides Pub/Sub and distributed limits. Keep AI off the delivery path. Use Groq with configurable models and grounded outputs only.
- Write Vitest and Supertest tests for changes. Run npm run format:check, npm run lint, npm run typecheck, npm test and npm run build at the root. Report actual results and blockers. Never fake completed endpoints or scores.
