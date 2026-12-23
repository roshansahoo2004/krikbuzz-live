# Krikbuzz Live API

## Implemented in Phase 1

| Method and path       | JSON body                                                           | Success               |
| --------------------- | ------------------------------------------------------------------- | --------------------- |
| GET /api/health       | none                                                                | 200 `{"status":"ok"}` |
| POST /api/auth/signup | `{"email":"fan@example.com","password":"<password>","name":"Asha"}` | 201 `{token,user}`    |
| POST /api/auth/login  | `{"email":"fan@example.com","password":"<password>"}`               | 200 `{token,user}`    |

The public user contains only `id` (UUID), `email`, `name` and `role` (FAN or ADMIN). Signup always creates a FAN. Extra JSON fields including role are rejected. Email is trimmed and lowercased, up to 254 characters. Names use 1–80 trimmed characters. Passwords must contain a non-whitespace character, have at least 8 JS string units and fit in 72 UTF-8 bytes. Passwords are never trimmed or returned.

Send `Authorization: Bearer <token>` on protected HTTP requests. Tokens expire after one hour. Health is a liveness probe. No protected business endpoints exist yet.

Errors use `{error:string,fields?:string[]}`. Codes include 400 for invalid JSON or input, 401 for invalid credentials or missing/invalid/expired tokens, 403 for insufficient role, 409 for duplicate email, 413 above 16 KiB, and 429 after 20 requests per IP per 15 minutes shared across the auth routes. Internal errors return 500 with a generic message.

## Reserved for future phases

| Method and path                      | Required behavior                                                                                                                      |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| GET /api/matches                     | List matches including always-live `demo`                                                                                              |
| GET /api/matches/:id/balls?since=seq | Return `{balls:[...]}` with seq strictly greater than since in ascending order                                                         |
| WebSocket /ws?matchId=demo&since=seq | Replay all missed balls once before live balls. Every delivery has `type:"ball"` and an increasing integer `seq`                       |
| POST /api/matches/:id/predictions    | Authenticated `{innings,over,bucket}`. Accept only `"0-5"`, `"6-10"`, `"11+"`                                                          |
| GET /api/matches/:id/leaderboard     | Rank fans by prediction points                                                                                                         |
| POST /api/matches/:id/chat           | Authenticated `{text}`. Limit 5 per user per 10 seconds. AI moderation returns 422 for abuse. Broadcast accepted messages in real time |
| POST /api/matches/:id/ask            | `{question}` → `{answer}` grounded in deterministic database statistics, with refusal when unavailable                                 |
| POST /api/matches/:id/simulate       | Requires Bearer token and ADMIN role                                                                                                   |

Use one-based innings and over numbers. Resolve the active cycle on the server. The cursor is exclusive and starts at 0. Keep sequence values as JSON numbers within the safe integer range. Response bodies not specified by the assessment remain open until their phase.
