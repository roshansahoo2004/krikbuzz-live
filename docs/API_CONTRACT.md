# Krikbuzz Live API

## Production endpoints

- Public `GET /api/health` always returns HTTP 200 with `{"status":"ok"}` while Express is serving. Use this for liveness.
- Public `GET /api/ready` checks for the demo record and a Redis ping with a two-second response deadline. Success returns 200 `{"status":"ready"}`. Failure or timeout returns 503 `{"status":"unavailable"}`. It returns no infrastructure details. Check actual score freshness and optional provider status separately.
- API responses carry `Cache-Control: no-store`. Production browsers use HTTPS and WSS on one origin by default. Exact additional origins must be configured for both HTTP and WebSocket access. See the [deployment guide](DEPLOYMENT.md). No existing payload or sequence number changes.

## Commentary and provider routing

All existing routes, authorization and sequence semantics remain in force. The same public ball serializer serves HTTP history, archive, admin simulation and WebSockets. New balls add optional `detail` to the persisted snapshot and delivery view. It contains length, line, variation, shot, direction, contact, fielding, boundary, dismissal, batterRuns, faced, bowlerWickets, stand, milestones and phase. Nullable fields indicate inapplicable or unavailable facts. Stand includes extras and refers to the partnership ending on a wicket. Historical records can omit detail. Stable player IDs remain the wire format.

The immediate `commentary` string uses source `fallback` and the browser label **Simulated commentary**. A committed model selection uses `ai` and **AI commentary**. Models choose among grounded clauses. A commentary patch still references an existing seq and never advances the ball cursor. The updates=1 channel accepts up to 500 characters for this patch. Milestones stay associated with the ball even after a patch. The calculated end-of-over report is a browser view with no extra inference.

GET /api/matches/demo/ai-metrics remains ADMIN-only and sends Cache-Control no-store. Existing jobs and completionRate include both summary and commentary work. The separate commentaryCoverage object counts every stored demo delivery once. Fields are balls, ai, local, aiPercent and localPercent. Percentages are null on an empty ledger. Historical lines count toward this lifetime figure. Deferred rows appear as commentary jobs with status deferred.

The provider object includes enabled, active, task order, successfulFailovers and a providers array. Per-provider entries include configured models, local availability by task, authenticationRejected, lastSuccess (Unix ms or null), lastFailure (category or null), request and token counters, recent sanitized results, backgroundUntil, circuits and usage. Each usage entry separates local ceilings, Redis rolling reservations and observed headers. Unknown provider limits remain null. Counters reset per process, Redis admission covers cooperating processes and PostgreSQL coverage survives restarts. No keys, drafts, prompts or raw provider responses are returned. The existing public /ask response remains exactly `{ "answer": "..." }`.

## Phase 7 Web Push

Push routes return JSON with Cache-Control no-store. Except for the public key, every route requires the existing verified Bearer token. Devices belong to one account. Use the device UUID returned by registration. The filter is the **batting** team losing a wicket, one of IND, AUS or ALL.

| Method and path             | Request                                                                                            | Success                                                         |
| --------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| GET /api/push/public-key    | Public                                                                                             | 200 `{publicKey: string \| null}`                               |
| POST /api/push/subscribe    | `{team,subscription:{endpoint,expirationTime?,keys:{p256dh,auth}}}` from PushSubscription.toJSON() | 201 `{id,team,fingerprint}`                                     |
| GET /api/push/preferences   | No body                                                                                            | 200 `{devices:[{id,team,fingerprint}]}`                         |
| PATCH /api/push/preferences | `{id,team}`                                                                                        | 200 `{id,team}`                                                 |
| DELETE /api/push/subscribe  | `{id}` or `{endpoint}` on sign-out                                                                 | 200 `{disabled:true}`                                           |
| POST /api/push/test         | `{id}`                                                                                             | 200 `{accepted:true}` when the push service accepts the request |

The fingerprint is SHA-256 of the endpoint for matching the local browser without listing private URLs or encryption keys. Repeated registration of the same credentials returns the same device. Change its filter via PATCH. Up to ten devices per account, ten registration attempts and two test sends per minute per account. Ordinary errors use `{error,fields?}`. Expect 400 for invalid payloads or unsupported destinations, 401 for authentication, 404 for missing or unowned devices, 409 for registration conflicts or device limits, 410 for expired test recipients, 413 above 5 KiB, 429 with Retry-After for limits and 503 for unavailable checks, keys or provider.

Push payloads contain title, body, tag and expires (Unix milliseconds). A wicket tag combines demo and the committed ball sequence. It does not allocate a sequence or add socket frames. Voice submissions use the unchanged POST /api/matches/demo/ask after review. Offline data is read-only.

## Phase 6 read extensions

Public GET `/api/matches/demo/archive?cycle=7&before=1520` returns `{cycle, balls, nextBefore}`. Omit cycle for the active cycle. Omit before to begin at the newest delivery. Each page contains up to 128 standard ball objects in ascending sequence order, strictly below the optional cursor. Use nextBefore with the **same cycle** to read earlier pages. Null ends pagination. An empty cycle returns an empty array. Unknown matches and cycles return 404. Invalid or extra fields return 400. Both parameters must be positive decimal integers. Cycle must fit a signed 32-bit integer and before a safe JavaScript integer. This endpoint never advances the WebSocket cursor. The assessment replay endpoint still returns all deliveries after since.

GET chat remains public. With a valid Bearer token the response adds `mine: string[]`, the IDs of this viewer's messages on this page. Match by membership, not position or display name. Invalid supplied credentials return 401. The public history, POST result and socket message schemas are unchanged. IDs of other users are never added to chat frames.

Wire player IDs remain stable. Display names are a browser presentation of those IDs, including in historical server-generated text.

## Implemented in Phase 1

| Method and path       | JSON body                                                           | Success               |
| --------------------- | ------------------------------------------------------------------- | --------------------- |
| GET /api/health       | none                                                                | 200 `{"status":"ok"}` |
| POST /api/auth/signup | `{"email":"fan@example.com","password":"<password>","name":"Asha"}` | 201 `{token,user}`    |
| POST /api/auth/login  | `{"email":"fan@example.com","password":"<password>"}`               | 200 `{token,user}`    |

The public user contains only `id` (UUID), `email`, `name` and `role` (FAN or ADMIN). Signup always creates a FAN. Extra JSON fields including role are rejected. Email is trimmed and lowercased, up to 254 characters. Names use 1–80 trimmed characters. Passwords must contain a non-whitespace character, have at least 8 JS string units and fit in 72 UTF-8 bytes. Passwords are never trimmed or returned.

Send `Authorization: Bearer <token>` on protected HTTP requests. Tokens expire after one hour. Health is a liveness probe. Manual simulation requires ADMIN.

Errors use `{error:string,fields?:string[]}`. Codes include 400 for invalid JSON or input, 401 for invalid credentials or missing/invalid/expired tokens, 403 for insufficient role, 409 for duplicate email, 413 above 16 KiB, and 429 after 20 requests per IP per 15 minutes shared across the auth routes. Internal errors return 500 with a generic message.

## Phase 2 simulated match APIs

Scores and events are computer-generated. Player identifiers such as `IND-1` and `AUS-5` remain stable on the wire and in stored commentary. Only the presentation layer expands them to real names. Historical deliveries retain their original bowler, including `AUS-7` in older cycles. The simulated flag covers each entire match or event, including nested statistics. Match, cycle, innings, over and delivery identify an attempt. Cycles, innings, overs and attempts start at 1. Attempts count illegal deliveries as well. Only seq continues across all cycles. Match and ball reads are public. Unknown IDs return 404.

### GET /api/matches

Returns 200 with a single snapshot from the active demo row. Example after a first wide, with player arrays shortened for readability.

```json
{
  "matches": [
    {
      "id": "demo",
      "simulated": true,
      "status": "LIVE",
      "teams": [
        { "id": "IND", "name": "India" },
        { "id": "AUS", "name": "Australia" }
      ],
      "cycle": 1,
      "innings": 1,
      "lastSeq": 1,
      "attempts": 1,
      "overRuns": 1,
      "scoreboard": {
        "battingTeam": "IND",
        "bowlingTeam": "AUS",
        "runs": 1,
        "batRuns": 0,
        "extras": { "wides": 1, "noBalls": 0, "total": 1 },
        "wickets": 0,
        "legalBalls": 0,
        "overs": "0.0",
        "runRate": 0,
        "target": null,
        "runsRequired": null,
        "requiredRunRate": null,
        "ballsRemaining": 120,
        "freeHit": false
      },
      "striker": "IND-1",
      "nonStriker": "IND-2",
      "bowler": "AUS-5",
      "batting": [
        {
          "player": "IND-1",
          "runs": 0,
          "balls": 0,
          "fours": 0,
          "sixes": 0,
          "out": false,
          "strikeRate": 0
        }
      ],
      "bowling": [
        {
          "player": "AUS-5",
          "runs": 1,
          "legalBalls": 0,
          "wickets": 0,
          "overs": "0.0",
          "economy": 0
        }
      ],
      "previousResult": null
    }
  ]
}
```

The active snapshot includes all 11 batters and five bowlers. Overs are display strings. Use legalBalls for arithmetic. In innings 2, target and runsRequired are integers and requiredRunRate is a number during play. previousResult is the most recent finished cycle or null. The current striker and bowler are for the next attempt.

### GET /api/matches/demo/balls?since=0

Returns 200 with every persisted attempt after the exclusive cursor through the last sequence at request start. Omitted since defaults to zero. Supply one decimal integer from 0 through 9007199254740991. Unknown, repeated or invalid parameters return 400. An up-to-date or future cursor returns `{"balls":[]}`. Pages are streamed as one JSON object. The following example is also the Phase 3 delivery payload inside the array.

```json
{
  "balls": [
    {
      "type": "ball",
      "simulated": true,
      "matchId": "demo",
      "seq": 1,
      "cycle": 1,
      "innings": 1,
      "over": 1,
      "delivery": 1,
      "batter": "IND-1",
      "nonStriker": "IND-2",
      "bowler": "AUS-5",
      "batRuns": 0,
      "extras": { "wides": 1, "noBalls": 0, "total": 1 },
      "totalRuns": 1,
      "completedRuns": 0,
      "wicket": null,
      "isLegal": false,
      "freeHit": false,
      "firstDelivery": true,
      "overComplete": false,
      "overRuns": 1,
      "inningsComplete": false,
      "matchComplete": false,
      "result": null,
      "scoreboard": {
        "battingTeam": "IND",
        "bowlingTeam": "AUS",
        "runs": 1,
        "batRuns": 0,
        "extras": { "wides": 1, "noBalls": 0, "total": 1 },
        "wickets": 0,
        "legalBalls": 0,
        "overs": "0.0",
        "runRate": 0,
        "target": null,
        "runsRequired": null,
        "requiredRunRate": null,
        "ballsRemaining": 120,
        "freeHit": false
      },
      "timestamp": "2026-12-23T15:00:00.000Z"
    }
  ]
}
```

The ball describes participants before delivery. Its scoreboard describes that innings immediately afterward, including the last attempt of an innings. Top-level freeHit applies to that delivery. scoreboard.freeHit indicates protection carried forward in that innings. A dismissal looks like `{"kind":"BOWLED","batter":"IND-1"}`. Results look like `{"cycle":1,"winner":"AUS","by":"wickets","margin":4}`. A defending win uses runs. A tie has a null winner, by set to tie and margin zero.

### POST /api/matches/demo/simulate

Send a Bearer admin token and no body or an empty JSON object. Returns 200 with a single committed ball object matching the array element above. The server generates the outcome. Extra JSON fields return 400. Missing or invalid authentication returns 401 and a fan receives 403.

## Phase 3 WebSocket protocol

Open `ws://localhost:4000/ws?matchId=demo&since=0` or use the Vite proxy at port 5173. Use wss over HTTPS. The endpoint is public and read-only. Origin is checked against CORS_ORIGINS when present. Clients without an Origin header are supported. No authorization or subscription message is necessary.

The exact path is /ws. Supply matchId once. Omitted since means zero. Supply at most one since value containing only decimal digits in the non-negative safe integer range. Invalid or extra parameters return 400, unknown paths or matches 404, disallowed browser origins 403 and a future WebSocket cursor 409. At capacity or during a database validation failure the upgrade returns 503. Unlike HTTP replay, a future cursor cannot subscribe until corrected.

After HTTP 101, each text frame is a single delivery object matching the example inside the HTTP balls array, including all persisted fields. There is no wrapper, greeting or replay marker. The exclusive cursor advances across innings and cycles. A caught-up client waits for the next commit. Protocol ping and pong are handled separately from application frames. Client application messages close the connection with 1008.

Load GET /api/matches first. Its lastSeq and score are one snapshot. attempts and overRuns track the in-progress over. Fetch recent history for display, dropping anything beyond lastSeq, and open /ws using that lastSeq. Apply only cursor + 1. Ignore earlier duplicates and reconnect from the last applied cursor on gaps. If state is lost, fetch a fresh snapshot. Never restore an isolated cursor. A disconnect can occur between receipt and application, so network delivery across connections is not exactly once.

## Phase 4 predictions

Use demo for :id. All prediction and leaderboard responses use Cache-Control no-store. Protected calls use the Bearer header described above. Signup and login still return the original user and token contract. No role, user ID, cycle, result or points are accepted in prediction JSON.

### GET /api/matches/:id/predictions/window

Public, with optional authentication. Returns 200. For a signed-in fan, prediction is that fan's existing pick for this target or null. Guests receive null. Open describes match eligibility. An existing pick cannot be edited or submitted again. Times are UTC. nextDueAt is the next scheduled attempt, not a guaranteed deadline for the requested over.

```json
{
  "cycle": 7,
  "innings": 1,
  "battingTeam": "IND",
  "over": 5,
  "open": true,
  "serverTime": "2026-12-23T15:03:00.000Z",
  "nextDueAt": "2026-12-23T15:03:01.000Z",
  "prediction": null
}
```

Over numbers start at 1. For example 3.5 means 23 legal balls, with over 4 in progress. Target 5 stays open through 4.0 until the first attempt of over 5. If that attempt is a wide the display remains 4.0 and the target becomes 6. At innings start the target is 1. Once over 20 begins the window returns open false and over null until the next innings.

### POST /api/matches/:id/predictions

Requires FAN. The optional X-Match-Cycle header is the expected positive cycle number. The browser always sends it so that a delayed request cannot silently enter another game. The database determines the actual active cycle. A client omitting the header submits against the active cycle at lock acquisition. Send exactly these fields as application/json.

```json
{ "innings": 1, "over": 5, "bucket": "6-10" }
```

Innings must be integer 1 or 2 and over an integer from 1 through 20. Bucket must be "0-5", "6-10" or "11+". Only the current eligible target is accepted. Success returns 201.

```json
{
  "prediction": {
    "cycle": 7,
    "innings": 1,
    "over": 5,
    "bucket": "6-10",
    "status": "PENDING",
    "points": 0,
    "actualRuns": null,
    "actualBucket": null,
    "createdAt": "2026-12-23T15:03:00.000Z",
    "settledAt": null
  }
}
```

### GET /api/matches/:id/predictions/me

Requires FAN. Defaults to the active cycle. Optional ?cycle=7 selects a historical cycle. A single cycle has at most 40 picks ordered by innings and over descending. Only the verified subject's rows are returned. Empty results have predictions [] and totalPoints 0. A VOID row has settledAt, zero points and null actualRuns and actualBucket.

```json
{
  "cycle": 7,
  "totalPoints": 10,
  "predictions": [
    {
      "cycle": 7,
      "innings": 1,
      "over": 5,
      "bucket": "6-10",
      "status": "SETTLED",
      "points": 10,
      "actualRuns": 8,
      "actualBucket": "6-10",
      "createdAt": "2026-12-23T15:03:00.000Z",
      "settledAt": "2026-12-23T15:03:14.000Z"
    }
  ]
}
```

### GET /api/matches/:id/leaderboard

Public, 200. Optional ?cycle=7 selects a historical cycle. Only settled predictions in the specified or current cycle count. Empty results have leaderboard []. Sort by points, exact picks and settled picks descending, then user UUID ascending. Rank is one-based.

```json
{
  "cycle": 7,
  "leaderboard": [
    {
      "rank": 1,
      "userId": "c6b42150-7150-4abb-a48d-77839deeb04a",
      "name": "Asha",
      "totalPoints": 10,
      "settled": 1,
      "correct": 1,
      "adjacent": 0,
      "incorrect": 0
    }
  ]
}
```

### Errors and live updates

Errors use `{"error":"message"}` with optional `"fields":["bucket"]` for validation failures.

| Status    | Meaning                                                                                                                             |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 400       | Invalid JSON, fields, query or cycle header                                                                                         |
| 401       | Invalid or expired credentials, or missing credentials on a protected route                                                         |
| 403       | Authenticated role is not FAN on a fan-only endpoint                                                                                |
| 404       | Unknown match or requested cycle                                                                                                    |
| 409       | Duplicate pick, stale cycle, unavailable innings, wrong target or locked over. Fetch the new window and ask the fan to choose again |
| 413 / 415 | Prediction JSON exceeded 1 KiB or used an unsupported encoding                                                                      |
| 500       | Internal server error                                                                                                               |

Use `/ws?matchId=demo&since=100&updates=1` to opt into two additional public text frame types. The default Phase 3 connection still receives only balls. Each invalidation follows its triggering ball and identifies that ball's cycle, innings and over. No seq, fan identity or private picks are sent. Fetch the latest state instead of using the event as a new target. Refresh both resources on every reconnect.

```json
{
  "type": "prediction_window",
  "matchId": "demo",
  "cycle": 7,
  "innings": 1,
  "over": 5
}
```

```json
{
  "type": "leaderboard_updated",
  "matchId": "demo",
  "cycle": 7,
  "innings": 1,
  "over": 5
}
```

The window signal follows a first attempt or innings closure. A leaderboard signal follows each over or innings closure, even if nobody picked that over. Refresh standings and authenticated history. The ball cursor never advances for these frames.

## Phase 5 chat and AI

| Method and path            | Required behavior                                                                                                                      |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| POST /api/matches/:id/chat | Authenticated `{text}`. Limit 5 per user per 10 seconds. AI moderation returns 422 for abuse. Broadcast accepted messages in real time |
| POST /api/matches/:id/ask  | `{question}` → `{answer}` grounded in deterministic database statistics, with refusal when unavailable                                 |

Use demo for :id. Both POST requests require application/json with exactly one string field, 1–300 UTF-16 units after trimming. No identity or role fields. No API key in the browser. Validation and authentication errors follow the existing error format. Invalid input returns 400, missing or rejected credentials 401 on protected routes, unsupported match 404, oversized JSON above 4 KiB 413, rejected chat 422, rate limit 429 with Retry-After in seconds, and unavailable required checks 503.

### Chat

POST /api/matches/demo/chat requires a verified Bearer token. Send `{"text":"What a brilliant boundary!"}`. Five validated attempts per authenticated user per rolling ten seconds across matches and processes, including attempts later rejected. The cycle is resolved after moderation at insertion. Success is 201 with the following shape. Values are illustrative.

```json
{
  "message": {
    "id": "51",
    "cycle": 7,
    "name": "Asha",
    "text": "What a brilliant boundary!",
    "createdAt": "2026-12-24T08:00:00.000Z"
  }
}
```

GET /api/matches/demo/chat is public. Returns 200 `{cycle,messages,nextBefore}` with the same message fields. The latest 30 approved messages in the active cycle are returned oldest first. Optional query parameters include cycle (positive integer), limit (1–50), before (exclusive positive decimal message ID). To fetch older messages keep cycle fixed and pass nextBefore until it is null. IDs are strings preserving PostgreSQL bigint precision. They have no relation to ball sequences.

### Ask the Match

POST /api/matches/demo/ask is public. Example request `{"question":"What is the current score?"}` returns 200 `{"answer":"India are 48/2 after 5.3 overs."}` for that snapshot. The X-Match-Seq header identifies the snapshot. Unavailable information returns 200 `{"answer":"That information is not available in the stored match data."}`. Thirty valid questions per rolling minute per client IP or IPv6 subnet. Trusted proxy configuration affects this identity.

Player leaders by runs, wickets, sixes and fours cover the current match cycle including both innings. Ties list all joint leaders. Current score, rate, chase, extras, batters, bowler and balls remaining refer to the active innings. Last and highest-scoring over use completed overs of that innings. Compare teams during the chase. Previous winner uses the most recently completed cycle. Standard questions work without inference.

### Delivery updates and summaries

Every ball in history, simulation and WebSocket delivery now also has `commentary:string` and `source:"fallback"|"ai"`. Fallback is computed from the delivery. Only these two fields may change later. Public GET /api/matches/demo/commentary returns `{balls:[{seq,commentary,source:"ai"}]}` for completed lines among the latest 16 balls in descending order. GET /api/matches/demo/summaries returns `{enabled,askAvailable,summaries}` for the last two completed innings, newest first. Optional ?cycle=7 restricts to one cycle. Each summary has cycle, innings, battingTeam, highlights and source. Highlights are null until generated, then exactly three strings. enabled describes configuration and askAvailable also considers the local circuit breaker.

Use **updates=1** on the existing WebSocket to receive these additional public updates alongside prediction signals. Default connections retain the ball-only contract.

```json
[
  {
    "type": "chat",
    "matchId": "demo",
    "message": {
      "id": "51",
      "cycle": 7,
      "name": "Asha",
      "text": "What a brilliant boundary!",
      "createdAt": "2026-12-24T08:00:00.000Z"
    }
  },
  {
    "type": "commentary",
    "matchId": "demo",
    "seq": 1576,
    "source": "ai",
    "commentary": "FOUR from IND-2! IND 48/2."
  },
  {
    "type": "summary",
    "matchId": "demo",
    "cycle": 7,
    "innings": 1,
    "battingTeam": "IND",
    "source": "ai",
    "highlights": [
      "India finished on 160/6.",
      "IND-2 leads with 62 runs.",
      "Over 8 produced 18 runs."
    ]
  }
]
```

Only type ball advances since. Commentary references an existing seq. Reconcile from HTTP after reconnect. Chat IDs and cycle/innings identify updates independently of delivery order.

GET /api/matches/demo/ai-metrics requires ADMIN. It reports job counts by kind and status, including deferred commentary, and completionRate (done divided by all work, null when empty). Each provider includes process counters, active requests, per-model circuits, recent task status and request token counts. For each model, usage includes local ceilings, Redis rolling estimates (rpm/rpd/tpm/tpd, delay and cooldowns in ms) and the most recent shared provider header observation if available. Reset times are Unix milliseconds. Null means unavailable. Estimates cover only processes sharing this Redis namespace.

A rejected message returns 422. An unavailable or ambiguous chat safety check returns 503 with `{"error":"..."}` and Retry-After in whole seconds when a delay is known. No rejected or unverified message is stored. The independent five-attempt chat limit still returns 429.
