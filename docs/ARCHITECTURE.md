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

## Phase 2 simulator and transactions

The only timer starts after the HTTP server listens. The app factory and ordinary tests never start it. Creation uses INSERT ON CONFLICT DO NOTHING inside a transaction with the first cycle and innings. Startup loads existing state without altering history. A worker awaits each poll before sleeping up to 150 ms. SIGINT and SIGTERM abort the sleep and drain the in-flight write before disconnecting.

1. PostgreSQL owns one shared nextDueAt per match. Each instance polls for due work. A READ COMMITTED transaction takes SELECT FOR UPDATE on the match only if due or explicitly requested by an admin. Read clock_timestamp() and recheck the locked deadline after waiting. Only the winner can consume that deadline. Each accepted delivery advances it to database time plus the configured interval. Manual requests always add a server-generated delivery and rearm the schedule. A scheduled delivery that already committed remains valid. All workers must use the same interval. Missed deadlines produce one delivery on recovery with no catch-up burst.
2. Read the locked Match.state JSONB and verify its open MatchCycle and Innings. Compute lastSeq + 1 as bigint and check the safe wire range. Apply the pure reducer. Save the Ball and its immutable snapshot, close completed periods, open successors and save the next state, sequence and deadline atomically. A crash before commit releases the lock on disconnect and leaves work due. After commit any surviving process can take the next deadline. No process-local leader, counter or scoreboard is required. A single Match read supplies a consistent score and cursor. The new JSON columns allow null for pre-existing rows. The simulator requires populated state and snapshots and fails on missing data instead of resetting history.

### Future prediction transactions

Use the same Match row lock. The reducer records firstDelivery even on a wide or no-ball, overRuns including penalties, overComplete after six legal balls, inningsComplete and matchComplete. The first attempted ball starts an over. An innings can end mid-over, so check inningsComplete separately when defining settlement for a partial over. 3. A prediction transaction takes the same Match lock first. Check the active cycle, innings and target over after acquiring it. Reject past/started overs by testing for any delivery, including a first wide or no-ball. Insert while holding the lock. The primary key rejects concurrent duplicates. Whichever transaction takes the lock first defines the boundary. 4. When an over closes, sum all attempts including the closing ball inside the writer transaction. Compute bucket distance in LOW, MEDIUM, HIGH order. Award 10 for distance zero, 3 for one and 0 for two. Update only PENDING rows with actualRuns, points, settledAt and SETTLED status. Void unreachable future picks at innings end. Sum settled rows for the leaderboard so a retry cannot double-credit points.

## Simulated scoring rules

India bats first each cycle. Eleven fictional players per team use stable IDs IND-1 through IND-11 and AUS-1 through AUS-11. Players 7–11 bowl round-robin, at most four overs each and never consecutive overs. The injected random source selects independent outcomes. This is a synthetic demonstration with no real-world player statistics.

The pure score function takes the previous innings and one typed outcome. Runs off the bat are 0, 1, 2, 3, 4 or 6. Fours and sixes are boundaries. One wide penalty plus any physical runs are wides. No-balls add one penalty plus bat runs. Rotate on odd completed runs, then swap again after six legal deliveries. Wides and no-balls consume attempts only. A no-ball grants a free hit that survives further illegal deliveries. Only bowled and LBW are generated, on legal deliveries without free-hit protection. The next unused batter replaces the striker. Run-outs, catches, byes, leg-byes, reviews, rain adjustments, substitutions, tosses and super overs are outside this model.

Current run rate is runs × 6 / legal balls. Display overs as quotient and remainder. Batter strike rate is runs × 100 / balls faced (all non-wides in this model). Bowler economy is conceded runs × 6 / legal balls, including all generated extras. Zero denominators yield zero. Required rate uses runs still needed and remaining legal balls, with null outside a chase or on a failed closed chase. Remaining balls show unused legal-ball quota.

Ten wickets or 120 legal balls ends the innings. Australia chases the first total plus one. A winning penalty ends play immediately, physical runs stop at the target and a winning boundary counts in full. A tie stands. Winning margins use wickets remaining or runs ahead. The closing event preserves its final scoreboard and result. The active state moves immediately into the chase or next cycle and retains the most recent completed result.

## Phase 3 transport

Simulator accepts an optional Publish callback taking a CommittedBall. It runs only after the Prisma transaction resolves. Its failure is logged independently of the committed write. Notifications can arrive late, out of order or be lost. Replay uses the same ballView serializer. HTTP freezes lastSeq and streams ascending 256-row pages up to that cursor with backpressure, so concurrent inserts cannot extend a request indefinitely.

Use native ws. Subscribe to Redis match notifications before reading the committed high-water mark. Each connection owns a single serialized drain loop with cursor initialized to since. Fetch ordered pages of durable balls above the cursor up to that mark. Send each once in order, advancing the cursor as frames are queued. While replaying, notifications only raise the pending mark. Recheck it before going idle. Live notifications use the same loop. Never forward Pub/Sub payloads directly. Periodically reconcile against Match.lastSeq and reconcile after resubscription to recover lost publishes or a crash after commit. Bound socket backlog, reconnect slow clients, and have clients track the last applied seq and discard repeats.

## Planned AI and chat

Use server-only GROQ_API_KEY and configurable GROQ_COMMENTARY_MODEL, GROQ_MODERATION_MODEL and GROQ_QA_MODEL. Queue commentary after broadcasting, verify output against the stored delivery, and fall back to deterministic wording on mismatch or timeout. Restrict questions to supported statistics computed by typed database queries. Validate a structured selection of known facts and render the answer from those facts. Refuse unavailable information. Never execute model-supplied SQL.

Use an atomic Redis sliding window of 5 messages per 10 seconds per authenticated user across instances. Moderate before storing, reject abusive text with 422 and fail closed on moderation failure. Publish accepted chat after commit.
