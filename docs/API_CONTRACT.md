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

## Reserved for future phases

| Method and path                   | Required behavior                                                                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| POST /api/matches/:id/predictions | Authenticated `{innings,over,bucket}`. Accept only `"0-5"`, `"6-10"`, `"11+"`                                                          |
| GET /api/matches/:id/leaderboard  | Rank fans by prediction points                                                                                                         |
| POST /api/matches/:id/chat        | Authenticated `{text}`. Limit 5 per user per 10 seconds. AI moderation returns 422 for abuse. Broadcast accepted messages in real time |
| POST /api/matches/:id/ask         | `{question}` → `{answer}` grounded in deterministic database statistics, with refusal when unavailable                                 |

Use one-based innings and over numbers. Resolve the active cycle on the server. The cursor is exclusive and starts at 0. Keep sequence values as JSON numbers within the safe integer range. Response bodies not specified by the assessment remain open until their phase.
