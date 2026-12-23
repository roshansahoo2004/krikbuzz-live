# Krikbuzz Live development rules

AccioJob Full Stack Round 2, four-day assessment. Stay within the requested phase. Phase 1 covers workspaces, services, schema, health and authentication only. Preserve [the API contract](docs/API_CONTRACT.md), [architecture](docs/ARCHITECTURE.md) and [plan](docs/IMPLEMENTATION_PLAN.md). Update those documents with decisions as features land.

- Use npm workspaces, strict TypeScript and ESM. Keep backend imports compatible with compiled Node (.js extensions). Use React, Vite and Tailwind for mobile-first accessible interfaces.
- Validate boundary input and environment with Zod. Never expose secrets, password hashes or raw exceptions. Keep real env files ignored. Signup is FAN only. Guard admin actions with verified JWT and current database role.
- Use PostgreSQL via Prisma. Commit reviewed SQL migrations with schema changes, preserve manual CHECK constraints and partial indexes, and regenerate the client. Ask before destructive operations. Keep unrelated files intact.
- Use native ws, never Socket.IO. Keep a single authoritative simulator and durable ordered replay. Redis provides Pub/Sub and distributed limits. Keep AI off the delivery path. Use Groq with configurable models and grounded outputs only.
- Write Vitest and Supertest tests for changes. Run npm run format:check, npm run lint, npm run typecheck, npm test and npm run build at the root. Report actual results and blockers. Never fake completed endpoints or scores.
