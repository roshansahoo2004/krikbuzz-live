# Four-day implementation plan

Phases 1–3 are implemented, including local 50-client and cross-instance replay verification. Phase 4 starts with predictions and leaderboard. Keep simultaneous submission and first-delivery tests in scope. The remaining phases describe acceptance criteria.

1. **Day 1, foundation** — Workspaces, Compose and hosted setup, migrations, environment validation, health, signup, login, JWT and role middleware, secure admin seed, API integration tests.
2. **Days 1–2, cricket engine and ball simulator** — Implement a deterministic reducer and single writer for demo. Cover extras, wickets, strike, overs, innings, match loops, rate calculations, sequence continuity after restart and concurrent writer attempts. Add match list, ordered ball history and admin-only simulation.
3. **Day 2, live transport** — Add native ws, Redis fan-out and gap recovery. Force a delivery during replay, disconnect, reconnect, inject duplicate notifications and verify identical ordered results across instances. Measure the maximum delivery interval under load.
4. **Day 3, predictions and community** — Transactional over locks, duplicate prevention, 10/3/0 settlement and leaderboard. Race submissions against a first wide. Test retries. Add moderated live chat, including multi-instance per-user rate limits and HTTP 422 for abuse.
5. **Day 3, grounded AI** — Configurable Groq models, asynchronous commentary and deterministic statistics for questions. Test timeouts, malformed output, unavailable facts and attempts to introduce invented statistics.
6. **Day 4, match centre and release** — Integrate auth, scores, commentary, predictions, leaderboard, chat and Q&A. Check narrow screens, keyboard navigation, contrast, focus, live announcements and loading, empty, reconnect and error states. Verify Docker-compatible deployment, secrets, migrations, TLS, proxy and WebSocket upgrades, multi-instance recovery and a full demo from a clean checkout.
