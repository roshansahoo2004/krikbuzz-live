# Architecture

## Phase 1 runtime

The React/Vite client checks the API through a same-origin /api proxy in development. Express 5 runs on Node with strict TypeScript, Helmet, explicit CORS origins, limited JSON bodies, Zod and a final error handler. Redis backs the shared IP limit. Keep direct client IPs unless the deployment has a known trusted proxy topology. Configure only verified proxy hops there. Rate limits fail closed on Redis errors.

PostgreSQL stores canonical lowercased emails under a unique constraint. Concurrent signups race on that constraint and the loser gets 409. bcrypt uses cost 12 and input is bounded before hashing. Unknown users still incur a bcrypt comparison. Tokens are HS256, issuer and audience restricted, with subject UUID and a one-hour lifetime. Each protected request reloads the public user from PostgreSQL so changes to roles and account deletion take effect immediately. The seed command only inserts new accounts. No public promotion path exists.

## Relational model

- User owns predictions and chat messages. Password hashes remain server-side.
- Match is a permanent stream such as demo. MatchCycle identifies each repeat by (matchId, cycle). Innings adds a one-based number. Composite foreign keys prevent cross-match or cross-cycle references. SQL partial unique indexes enforce at most one open cycle per match and one open innings per cycle.
- Ball uses (matchId, seq) as its replay index and primary key. The second unique index orders all attempts in a given over. Delivery counts attempts, including illegal balls. SQL checks guard positive positions, compatible extras, legal flags and paired wicket data. Store sequences as bigint internally, convert to a safe JS integer at the wire boundary. A check caps them at Number.MAX_SAFE_INTEGER.
- Prediction's composite primary key allows only one pick per user, match, cycle, innings and over. Separate indexes support pending over settlement and grouping settled points by fan within a cycle. Prisma enum values LOW/MEDIUM/HIGH map to the three bucket strings in PostgreSQL. Translate explicitly at the API boundary.
- ChatMessage belongs to a cycle and a user. Its indexed increasing ID gives stable pagination within a cycle. Redis enforces quotas. Keep history intact with restrictive foreign keys.

## Planned write transactions

These are design commitments for later phases. All writers must follow the same row-lock order.

1. Run one authoritative simulator. Hold a PostgreSQL advisory lock on a dedicated session per match. Perform simulator writes through that session so loss of leadership stops writes. A standby reloads committed state before emitting. Route admin requests through this owner. Keep demo cycling forever with a delivery at least every 3 seconds.
2. In a short READ COMMITTED transaction take SELECT FOR UPDATE on Match, then read the current cycle and innings. Reconstruct state from committed deliveries. Increment lastSeq with UPDATE RETURNING and insert the delivery in the same transaction. Rollback undoes both. Never reset lastSeq at an innings change, loop or restart. End the old innings/cycle before opening the next one. Commit before any broadcast or AI call.
3. A prediction transaction takes the same Match lock first. Check the active cycle, innings and target over after acquiring it. Reject past/started overs by testing for any delivery, including a first wide or no-ball. Insert while holding the lock. The primary key rejects concurrent duplicates. Whichever transaction takes the lock first defines the boundary.
4. When an over closes, sum all attempts including the closing ball inside the writer transaction. Compute bucket distance in LOW, MEDIUM, HIGH order. Award 10 for distance zero, 3 for one and 0 for two. Update only PENDING rows with actualRuns, points, settledAt and SETTLED status. Void unreachable future picks at innings end. Sum settled rows for the leaderboard so a retry cannot double-credit points.

## Planned scoring and delivery

Total runs are batRuns + wides + noBalls + byes + legByes. Only legal deliveries advance the six-ball over. Display overs as quotient and remainder of legal balls divided by six. Run rate equals 6 × runs / legal balls, with an explicit zero-ball display. Use dismissal kind and dismissed batter for wicket and strike rules, including run-outs on illegal deliveries. Track batter runs and bowler charges separately from byes and leg-byes.

Use native ws. Subscribe to Redis match notifications before reading the committed high-water mark. Each connection owns a single serialized drain loop with cursor initialized to since. Fetch ordered pages of durable balls above the cursor up to that mark. Send each once in order, advancing the cursor as frames are queued. While replaying, notifications only raise the pending mark. Recheck it before going idle. Live notifications use the same loop. Never forward Pub/Sub payloads directly. Periodically reconcile against Match.lastSeq and reconcile after resubscription to recover lost publishes or a crash after commit. Bound socket backlog, reconnect slow clients, and have clients track the last applied seq and discard repeats.

## Planned AI and chat

Use server-only GROQ_API_KEY and configurable GROQ_COMMENTARY_MODEL, GROQ_MODERATION_MODEL and GROQ_QA_MODEL. Queue commentary after broadcasting, verify output against the stored delivery, and fall back to deterministic wording on mismatch or timeout. Restrict questions to supported statistics computed by typed database queries. Validate a structured selection of known facts and render the answer from those facts. Refuse unavailable information. Never execute model-supplied SQL.

Use an atomic Redis sliding window of 5 messages per 10 seconds per authenticated user across instances. Moderate before storing, reject abusive text with 422 and fail closed on moderation failure. Publish accepted chat after commit.
