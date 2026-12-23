# Krikbuzz Live API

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

All cricket data is fictional. The simulated flag covers each entire match or event, including nested statistics. Match, cycle, innings, over and delivery identify an attempt. Cycles, innings, overs and attempts start at 1. Attempts count illegal deliveries as well. Only seq continues across all cycles. Match and ball reads are public. Unknown IDs return 404.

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
      "bowler": "AUS-7",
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
          "player": "AUS-7",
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
      "bowler": "AUS-7",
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

## Reserved for future phases

| Method and path            | Required behavior                                                                                                                      |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| POST /api/matches/:id/chat | Authenticated `{text}`. Limit 5 per user per 10 seconds. AI moderation returns 422 for abuse. Broadcast accepted messages in real time |
| POST /api/matches/:id/ask  | `{question}` → `{answer}` grounded in deterministic database statistics, with refusal when unavailable                                 |

Use one-based innings and over numbers. Resolve the active cycle on the server. The cursor is exclusive and starts at 0. Keep sequence values as JSON numbers within the safe integer range. Response bodies not specified by the assessment remain open until their phase.
