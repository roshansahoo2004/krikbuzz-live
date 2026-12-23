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

The simulator timer starts after the HTTP server listens. The app factory and ordinary tests never start it. Creation uses INSERT ON CONFLICT DO NOTHING inside a transaction with the first cycle and innings. Startup loads existing state without altering history. A worker awaits each poll before sleeping up to 150 ms. SIGINT and SIGTERM abort the sleep and drain the in-flight write before disconnecting.

1. PostgreSQL owns one shared nextDueAt per match. Each instance polls for due work. A READ COMMITTED transaction takes SELECT FOR UPDATE on the match only if due or explicitly requested by an admin. Read clock_timestamp() and recheck the locked deadline after waiting. Only the winner can consume that deadline. Each accepted delivery advances it to database time plus the configured interval. Manual requests always add a server-generated delivery and rearm the schedule. A scheduled delivery that already committed remains valid. All workers must use the same interval. Missed deadlines produce one delivery on recovery with no catch-up burst.
2. Read the locked Match.state JSONB and verify its open MatchCycle and Innings. Compute lastSeq + 1 as bigint and check the safe wire range. Apply the pure reducer. Save the Ball and its immutable snapshot, close completed periods, open successors and save the next state, sequence and deadline atomically. A crash before commit releases the lock on disconnect and leaves work due. After commit any surviving process can take the next deadline. No process-local leader, counter or scoreboard is required. A single Match read supplies a consistent score and cursor. The new JSON columns allow null for pre-existing rows. The simulator requires populated state and snapshots and fails on missing data instead of resetting history.

### Prediction transactions

The reducer records firstDelivery even on a wide or no-ball, overRuns including penalties, overComplete after six legal balls, inningsComplete and matchComplete. An innings can end mid-over, so check inningsComplete separately when defining settlement for a partial over.

1. A prediction transaction takes the same Match lock first. Check the active cycle, innings and target over after acquiring it. Reject past/started overs by testing for any delivery. Insert while holding the lock. The primary key rejects concurrent duplicates. Whichever transaction takes the lock first defines the boundary.
2. When an over closes, sum all attempts including the closing ball inside the writer transaction. Compute bucket distance in LOW, MEDIUM, HIGH order. Award 10 for distance zero, 3 for one and 0 for two. Update only PENDING rows with actualRuns, points, settledAt and SETTLED status. Void unreachable future picks at innings end. Sum settled rows for the leaderboard so a retry cannot double-credit points.

## Simulated scoring rules

India bats first each cycle. Eleven fictional players per team use stable IDs IND-1 through IND-11 and AUS-1 through AUS-11. Players 7–11 bowl round-robin, at most four overs each and never consecutive overs. The injected random source selects independent outcomes. This is a synthetic demonstration with no real-world player statistics.

The pure score function takes the previous innings and one typed outcome. Runs off the bat are 0, 1, 2, 3, 4 or 6. Fours and sixes are boundaries. One wide penalty plus any physical runs are wides. No-balls add one penalty plus bat runs. Rotate on odd completed runs, then swap again after six legal deliveries. Wides and no-balls consume attempts only. A no-ball grants a free hit that survives further illegal deliveries. Only bowled and LBW are generated, on legal deliveries without free-hit protection. The next unused batter replaces the striker. Run-outs, catches, byes, leg-byes, reviews, rain adjustments, substitutions, tosses and super overs are outside this model.

Current run rate is runs × 6 / legal balls. Display overs as quotient and remainder. Batter strike rate is runs × 100 / balls faced (all non-wides in this model). Bowler economy is conceded runs × 6 / legal balls, including all generated extras. Zero denominators yield zero. Required rate uses runs still needed and remaining legal balls, with null outside a chase or on a failed closed chase. Remaining balls show unused legal-ball quota.

Ten wickets or 120 legal balls ends the innings. Australia chases the first total plus one. A winning penalty ends play immediately, physical runs stop at the target and a winning boundary counts in full. A tie stands. Winning margins use wickets remaining or runs ahead. The closing event preserves its final scoreboard and result. The active state moves immediately into the chase or next cycle and retains the most recent completed result.

## Phase 3 transport

Simulator accepts an optional Publish callback taking a CommittedBall. It runs only after the Prisma transaction resolves. Its failure is logged independently of the committed write. Notifications can arrive late, out of order or be lost. Replay uses the same ballView serializer. HTTP freezes lastSeq and streams ascending 256-row pages up to that cursor with backpressure, so concurrent inserts cannot extend a request indefinitely.

### Technical walkthrough

1. **How does a fan catch up?** The native ws server shares Express's HTTP listener. It checks the match and cursor before upgrading and registers the peer in a match room. The room reads Match.lastSeq again after registration. Each peer has one writer that reads at most 64 durable deliveries at a time in ascending order. It verifies each next sequence and advances its cursor as frames are queued. Peers requesting the same page concurrently share one read and JSON serialization.
2. **What closes the replay race?** The second high-water read includes commits made during validation. Notifications during a read mark the room dirty for another pass. Notifications during a send raise the room high-water mark. The same writer keeps going until its cursor reaches that mark. There is no separate handoff queue. A commit after the writer goes idle requests a new pass. Stale notifications cannot lower the mark. A disconnected peer finishes at most the current database query and sends no more pages.
3. **Why keep PostgreSQL authoritative?** Redis cannot replay missed Pub/Sub messages. A local commit wakes the local room and publishes the sequence on krikbuzz:balls:demo. Each instance has dedicated publishing and subscribing connections and an independent auth limiter connection. Redis payloads are only wake-ups. The database supplies both the upper bound and the actual rows. Reconnection requests another read. Every 500 ms each occupied room also checks PostgreSQL, including when a writer crashes between commit and publish. That is normally up to one check interval plus query and network time during a Redis outage, with no hard bound during a database outage. Cold startup still requires Redis for the auth limiter.
4. **How can two processes simulate one match?** Every instance uses the same PostgreSQL deadline and lock described above. Either can consume a due tick. The next transaction observes the new deadline. On failover the other instance continues after the last commit without resetting the cursor.
5. **What happens to slow or dead peers?** A 512 KiB send budget per socket protects the event loop. Slow sockets are terminated and can resume from their applied cursor. Each process allows 2,000 pending or active connections, 4 KiB incoming payloads and no application writes. Ping every 20 seconds, terminate at the next unanswered check. On shutdown send 1001 and allow 1.5 seconds before termination. Origin checks reuse CORS_ORIGINS. Keep rate and connection controls at the public reverse proxy too.
6. **What breaks first at 100,000 fans?** The configured process cap is reached first. Across replicas the likely bottlenecks are network egress, socket memory, file descriptors, event-loop stalls and database demand during mass reconnects. At 1 KiB per frame every two seconds, 100,000 sockets would consume about 51 MB/s before transport overhead. Even a small fraction of the maximum per-client backlog is substantial. The local tests below do not demonstrate that capacity.
7. **How would we scale?** Distribute long-lived upgrades across replicas by active connection count. Route reconnections to any replica with the same PostgreSQL and Redis services. Scale with measured CPU, memory, network and event-loop delay. Reuse immutable replay pages, limit simultaneous historical queries and introduce a bounded recent-ball cache before expanding database read capacity. Track connection counts, reconnect storms, commit-to-receive percentiles, slow-client disconnects, query latency, cursor lag and Redis reconnects. Test failover and bursts separately.

### Browser lifecycle

The React effect gets a snapshot and the last 16 attempts for display. It filters the history to the snapshot cursor and opens a socket from that cursor so intervening commits are recovered. It reuses the pure cricket reducer for players and innings changes and checks totals against the committed scoreboard. The cursor advances only after successful application. The browser keeps no cursor in storage. Gaps trigger a reconnect and repeated data inconsistencies force a fresh snapshot. Retries start at 400 ms with jitter and stop growing at 10 seconds. A 12-second silence watchdog catches stalled connections. Offline pauses the connection. Cleanup aborts pending fetches, invalidates stale handlers and removes timers and browser listeners.

### Local verification

Same-host compiled backend and load clients, 50 sockets, 10 deliveries each. LOCAL mode uses Node's monotonic clock immediately inside the post-commit callback and on client message receipt before JSON parsing. IPC carries the start timestamp to the test process. Each received object is compared with the PostgreSQL-backed HTTP history. Intentional replay is excluded from live latency. Initial wall-clock measurements were discarded because Windows and Docker clocks drifted.

| Scenario                    | Connected / attempted | Messages / expected | Replay | Min ms | Median ms | P95 ms | P99 ms | Max ms | Over 1 s |
| --------------------------- | --------------------- | ------------------- | ------ | ------ | --------- | ------ | ------ | ------ | -------- |
| Single, 159–168             | 50/50                 | 500/500             | 0      | 2.268  | 3.339     | 11.964 | 12.476 | 12.584 | 0        |
| Two, 169–178                | 50/50                 | 500/500             | 0      | 2.311  | 3.798     | 10.985 | 15.194 | 15.326 | 0        |
| Two with reconnect, 179–188 | 60/60                 | 500/500             | 20     | 2.227  | 3.806     | 13.818 | 14.697 | 14.817 | 0        |

Zero missing, duplicate, out-of-order or mismatched events in all three runs. Ten peers left after 181 and rejoined the other instance after 183. The last writer on port 4001 was stopped after 188 and the survivor delivered 189–191. The two-instance run without reconnect had delivery intervals of 2.006–2.146 seconds. These intervals measure scheduling, separate from message latency.

## Phase 4 fan competition

### Authentication and privacy

After synchronous session restoration and the first match snapshot, `useGuestAccess` starts a single timer for guests. It reads the original millisecond timestamp in `krikbuzz.preview.startedAt` and schedules the remaining time to that timestamp plus 120 seconds. The earliest start wins if two tabs open together. Storage events, page restoration and returning to a visible tab recheck the absolute deadline. Effect cleanup removes the timer and listeners. Neither a WebSocket reconnect nor a cycle change creates a fresh deadline.

The native modal dialog makes the dashboard inert while the match subscription stays mounted. Voluntary login, signup and prediction prompts allow dismissal until expiry. A first automatic prompt opens on signup. Logout or JWT rejection writes a shared `krikbuzz.preview.ended` flag so returning guests must authenticate even if they signed out early. Valid tab sessions bypass both flags. Signing in on one tab does not copy credentials to other open tabs.

No user identifier or credential goes into preview storage. If storage is unavailable, an in-memory fallback covers the current document. Clearing storage, switching browsers or manipulating the clock can bypass this UX. It has no part in server authorization or public HTTP and WebSocket access.

The browser uses the original signup and login endpoints. Strict JSON validation excludes role from public signup. The navbar shows the public display name. The API client sends authorization only for signed-in prediction calls and refuses redirects. The token, ID, role and name are kept in tab-scoped sessionStorage for reloads with in-memory fallback. Passwords and email are excluded from session storage. Public score streams never receive credentials.

The client reads exp only to schedule local logout. Server middleware verifies the JWT signature, issuer, audience, subject and expiry and reloads the current database role. A 401 clears the matching session. Logout removes local state, including private history. A copied token could still be replayed until its one-hour expiry. JavaScript running on the same origin can read sessionStorage, so use HTTPS, restrictive script policies and trusted dependencies. Do not log tokens or password fields. A production design could add revocation or a short-lived in-memory token with an HttpOnly refresh cookie.

### Scoring

Each pick is worth 10 for the exact range, 3 for either adjacent range and 0 for the two ranges furthest apart. Adjacency is symmetric.

| Pick / actual | 0–5 | 6–10 | 11+ |
| ------------- | --: | ---: | --: |
| 0–5           |  10 |    3 |   0 |
| 6–10          |   3 |   10 |   3 |
| 11+           |   0 |    3 |  10 |

### Technical walkthrough

1. **How do late picks get blocked?** Read Match.state under SELECT FOR UPDATE in a READ COMMITTED transaction. Compute floor(legalBalls / 6) + 1 and add one if attempts is positive. Reject targets above 20, wrong innings or expected cycle, closed periods and any target with a persisted attempt. The read endpoint uses the same eligibility function. The browser sends X-Match-Cycle and binds selection to the cycle, innings and over. A changed target clears the selection.
2. **What if two fans or two tabs submit together?** Both take the match lock first. A composite primary key covers user, match, cycle, innings and over. INSERT ON CONFLICT DO NOTHING returns no inserted row on a duplicate, which becomes 409. Different fans have different keys.
3. **What if a ball arrives at the same time?** The simulator takes the identical row lock first. A pick that acquires it first can commit before the ball. A fan waiting behind the writer rereads the advanced state and receives 409 for the old over. Client clocks and the informational nextDueAt never decide eligibility.
4. **How is double scoring prevented?** The writer uses the reducer's running overRuns before resetting it. On six legal balls or earlier innings closure a parameterized SQL CASE updates only PENDING picks for that exact target. A partial over settles on actual team runs. Later unstarted overs in that innings become VOID. The delivery, results, timestamps and transitions commit or roll back together. A retry cannot change a settled row. There is no separately incremented points balance.
5. **Why PostgreSQL?** The existing keys, foreign keys, CHECK constraints, target and ranking indexes, transactional locks and rollback cover the integrity requirements. Actual bucket is a deterministic projection of persisted actualRuns. No extra schema or worker is required. Read endpoints use repeatable-read snapshots. A grouped query joins users once, counts outcomes and sums settled points. Order by total points, correct count and settled count descending then user ID ascending for stable ranks.
6. **How are replicas synchronized?** Every change to settled scores is tied to a committed ball. The existing local and Redis wake-ups cause each hub to drain PostgreSQL history. In that same ordered stream, clients opting into updates receive small public invalidations for opening attempts and closures. An invalidation has no sequence and never performs settlement. No ranking queries run on the ball delivery path. A missed publication is recovered by the 500 ms database check. Replayed signals are safe. The React client coalesces rapid refreshes for 60 ms, cancels stale reads and fetches fresh standings and personal state after reconnect. Submission refreshes only the submitting fan's window and history.
7. **What about match restarts?** A process restart retains every pending pick. A new simulated cycle starts a separate competition. Completed rows stay accessible by cycle. The UI offers the current and previous cycles. Pending and void rows do not contribute to rankings.
8. **How do illegal balls count?** attempts increments even for the first wide or no-ball and only resets after six legal balls. The penalty and all team runs enter overRuns. Neither an extra nor a free hit reopens the started over.
9. **What changes at 100,000 fans?** The per-match lock serializes writes and can delay delivery under a burst. Measure lock wait time, settlement duration, pool saturation, reconnect volume and leaderboard response size. Bound admission and apply per-user limits before the transaction. A larger system could share a lock among prediction writers on an over-specific gate and use an exclusive lock for the first delivery, preserving the uniqueness constraint. Cache ranked pages by match, cycle and committed version, stagger refetches and serve a bounded top list plus the viewer's rank. Partition old history and measure WAL and index cost before changing settlement. These are future improvements.

### Local Phase 4 verification

Two independent Prisma clients and Express applications accepted one of twelve simultaneous picks for the same fan. The eleven others returned 409. Tests used pg_blocking_pids to queue a submission or the first wide first, verified both outcomes, forced a rollback after settlement and checked retry safety. A separate hub test uses a private Redis channel and verifies public invalidations on another instance and after replay.

Same monotonic-clock methodology as Phase 3, compiled servers on ports 4100 and 4101, isolated PostgreSQL schema and normal 2,000 ms schedule. The third run also connected two competition listeners and submitted six authenticated fan requests to the two servers. All six completed in 75.49 ms. Both listeners saw the first attempt and closure of over 4. Both leaderboard responses were identical, with two exact and four adjacent results. These measurements are local samples.

| Scenario                            | Clients | Successful / attempted connections | Messages / expected | Replay | Min ms | Median ms | P95 ms | P99 ms | Max ms |
| ----------------------------------- | ------: | ---------------------------------- | ------------------- | -----: | -----: | --------: | -----: | -----: | -----: |
| Single, 1–10                        |      50 | 50/50                              | 500/500             |      0 |  2.214 |     3.315 | 10.115 | 10.726 | 10.836 |
| Two, 11–20                          |      50 | 50/50                              | 500/500             |      0 |  2.223 |     3.771 | 10.473 | 14.544 | 14.672 |
| Two with picks and reconnect, 21–36 |      50 | 60/60                              | 800/800             |     20 |  2.217 |     3.623 |  9.917 | 14.165 | 14.339 |

No missing, duplicated, misordered or mismatched ball payloads. All 1,780 live messages arrived within one second. Ten fans disconnected after 23 and rejoined after 25. Stopping the last writer on port 4100 left the survivor delivering 37–39. The automated Chrome fan check also confirmed signup, login, reload, submission, pending status, settlement, highlighted rank, reconnect and logout.

## Planned AI and chat

Use server-only GROQ_API_KEY and configurable GROQ_COMMENTARY_MODEL, GROQ_MODERATION_MODEL and GROQ_QA_MODEL. Queue commentary after broadcasting, verify output against the stored delivery, and fall back to deterministic wording on mismatch or timeout. Restrict questions to supported statistics computed by typed database queries. Validate a structured selection of known facts and render the answer from those facts. Refuse unavailable information. Never execute model-supplied SQL.

Use an atomic Redis sliding window of 5 messages per 10 seconds per authenticated user across instances. Moderate before storing, reject abusive text with 422 and fail closed on moderation failure. Publish accepted chat after commit.
