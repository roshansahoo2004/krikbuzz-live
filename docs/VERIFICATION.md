# Phase 8 release evidence

Local verification from a Windows working tree based on `b163137`. No third-party production load or public release. See [requirement coverage](TRACEABILITY.md) and [deployment assumptions](DEPLOYMENT.md).

## Engineering checks

- `npm.cmd test` passed all 283 tests across 17 files. Backend 225, frontend 58. All 279 baseline tests retained. Four additions in `backend/tests/auth.test.ts` check production secrets, origins and proxy settings, TLS for external data services, readiness failure independent of liveness, and API caching/CORS.
- `npm.cmd run build` compiled the Express backend and the React/Vite production shell. Vite reported JS 297.03 kB (95.89 gzip) and CSS 31.89 kB (8.45 gzip). Typecheck, lint, Prettier and Git whitespace checks passed. Both full `npm.cmd audit` and `npm.cmd audit --omit=dev` reported zero known vulnerabilities. No dependency updates.
- Prisma validation passed, all five migrations applied and no difference between the configured PostgreSQL schema and Prisma model. No new migration. The restricted role and grants belong only to the separate production provisioning path.
- `node scripts/container-check.mjs` built the production targets, initialized disposable PostgreSQL and Redis on private networks, applied the migrations and verified readiness, fan signup, no root API user and restricted DB grants. The runtime could enhance commentary but could neither delete balls nor rewrite sequence values. On the final check the cursor moved from 4 to 6 before restart and 10 afterward. The proxy replayed through 11 in order. The test saw graceful shutdown, HTTPS HTML, the service worker script and exact health JSON, trusting only the local test CA for the TLS check. This does not verify a public certificate or DNS.

## WebSocket measurements

Run on a quiet local machine with the build and local Compose data services ready. The scripts create private schemas on development PostgreSQL, use 4100/4101, isolate Redis notifications, and clean up only their own data. Never use production credentials.

```powershell
node --env-file=backend/.env scripts/outage-load.mjs --baseline
node --env-file=backend/.env scripts/outage-load.mjs
```

Each invokes `scripts/ws-load-test.mjs` with 50 concurrent clients and ten live sequences. Rows report milliseconds from writer post-commit callback to frame receipt on the same host's monotonic clock. Replay is counted separately from latency. Gaps are maxima across nine consecutive database timestamps per row. The normal harness uses a controlled responding model. Outage mode forces Groq 503, Gemini 429, OpenRouter timeout and stalled push.

| Mode   | Servers | Connections succeeded/attempted | Frames received/expected | Live + replay |   p50 |    p95 |    p99 |    Max | Max gap ms |
| ------ | ------: | ------------------------------: | -----------------------: | ------------: | ----: | -----: | -----: | -----: | ---------: |
| Normal |       1 |                           50/50 |                  500/500 |       500 + 0 | 3.771 |  9.972 | 10.476 | 10.695 |       2097 |
| Normal |       2 |                           60/60 |                  500/500 |      480 + 20 | 3.835 | 15.002 | 15.896 | 15.989 |       2137 |
| Outage |       1 |                           50/50 |                  500/500 |       500 + 0 | 3.866 |  9.849 | 10.419 | 10.613 |       2105 |
| Outage |       2 |                           60/60 |                  500/500 |      480 + 20 | 3.993 | 10.462 | 11.101 | 11.219 |       2099 |

Across 2,000 frames there were zero missing, duplicate, out-of-order, mismatched or unexpected disconnect events and zero live latencies over 1,000 ms. The two-server rows each include 10 reconnects after two missed deliveries, changing server. Every expected delivery was compared with HTTP history, allowing only a persisted fallback-to-AI enhancement. After each two-server run the survivor delivered 23, 24 and 25 after stopping the last writer. Local fallback details persisted on all 25 inspected outage rows including setup and failover.

Separately, `backend/tests/hub.test.ts` interrupts a dedicated Redis subscriber, checks recovery and covers lost publications, commits during replay, rollbacks, slow clients and heartbeat. The outage table does not measure Redis recovery time. No simultaneous whole Redis cluster shutdown, public network benchmarks, long soak or 100,000-client claim.

## AI checks

A single explicit read-only three-delivery commentary stage per configured provider returned validated results. Command form is `node --env-file=backend/.env scripts/providers-live.mjs groq commentary`. Substitute `gemini` or `openrouter`. Each consumes quota. The live calls used stored simulation facts and did not change the ledger.

| Route                          | Status   | Reported total tokens | Elapsed ms |
| ------------------------------ | -------- | --------------------: | ---------: |
| Groq `openai/gpt-oss-20b`      | HTTP 200 |                   831 |        567 |
| Google `gemini-3.1-flash-lite` | HTTP 200 |                   633 |       1257 |
| OpenRouter `openrouter/free`   | HTTP 200 |                   678 |       1410 |

Groq reported 78 requests and 6,857 tokens remaining in the relevant windows. No equivalent counters were observed for the other two. OpenRouter identifies the route here. No fixed underlying model or ongoing quota is inferred. Moderation, failover, intent interpretation and three-highlight summary tests used controlled providers for this release.

The local public history sample had **1,260/18,668** balls with persisted AI commentary (6.75%) and 17,408 with simulated descriptions (93.25%). There were 3,449 pending commentary jobs, 8,889 deferred balls and 114 stored summaries in 157 innings records. Historical rows can predate jobs. These percentages describe stored provenance, not a current daily service rate. The [capacity estimate](DEPLOYMENT.md#resource-budget) explains why continuous LLM coverage remains partial.

## Chrome checks

Run `node --env-file=backend/.env scripts/browser-check.mjs` after building. It uses Chrome, Playwright, a production Vite preview, compiled API, local Redis and an isolated accelerated simulation. Run the default flow and then set a single switch at a time in a clean PowerShell session. PWA verification grants permission in a temporary browser context and can contact the real push service.

```powershell
node --env-file=backend/.env scripts/browser-check.mjs
foreach ($flow in 'UI','PREVIEW','FAN','COMMUNITY','COMMENTARY','PWA') {
  Set-Item -Path ("Env:" + $flow + "_FLOW") -Value '1'
  try {
    node --env-file=backend/.env scripts/browser-check.mjs
    if ($LASTEXITCODE) { throw "Browser check failed for $flow" }
  } finally { Remove-Item -LiteralPath ("Env:" + $flow + "_FLOW") }
}
```

- Live play, XI before batting, figures from the opposing innings, both keyboard-operable tabs and retained selection passed. Offline from seq 26 recovered to 39. Australia started the chase and cycle 2 opened at seq 259.
- Both themes, navigation, focus, skip action, analytics, error/retry and horizontal overflow checks passed at 320, 375, 390, 768, 1024, 1440 and 1920 CSS px. No critical page or console exceptions observed. Deliberate failed HTTP cases and offline socket errors are expected. This is browser automation, without manual assistive-technology certification.
- The guest dialog stayed hidden at 116 seconds, became mandatory around 120.38 seconds and retained keyboard focus. Reload and a second tab shared the start time. Behind the gate play continued. Signup, login, invalid session and logout passed. A 6–10 prediction locked, duplicate control disabled, and 3 actual runs earned +3. A second run with 6 actual runs earned +10. The leaderboard and private state recovered after reconnect.
- Chat passed literal HTML rendering, 422, rolling 429, preserved drafts, second-viewer broadcast and recovery. Grounded scores, active players and unsupported-question refusal passed. The UI received a three-item first-innings recap with correct cycle and in-place AI lines. Highlights and reading older commentary passed.
- Chrome reported no installability errors. Ten shell files cached. Offline reload showed the last synced score, stats and disabled actions, then recovered from 3 to 5. Private cache exclusion and mandatory guest gate passed. No OS app installation performed.
- Real PushManager registration and two test sends returned success. The service worker observed trusted test and `demo-20` wicket pushes even with zero match windows. Display calls resolved. Browser notification enumeration returned zero, so actual OS banner presentation remains unconfirmed. A synthetic worker test ran separately. Browser speech recognition and playback were mocked for review, edits, explicit submission, denial and cancellation. No physical microphone, speech service or audio device verification.

The reviewed [desktop](screenshots/desktop-dark.png) and [mobile](screenshots/mobile-light.png) images are included with the documentation. All original captures are local and ignored under `.local/`. Examples include `desktop-dark.png`, `mobile-light.png`, `desktop-stats.png`, `australia-xi.png`, `commentary-highlights.png`, `guest-mobile.png`, `prediction.png`, `leaderboard.png`, `community-mobile.png` and `offline-scorecard.png`.

## Security and submission

Reviewed the reachable Git history, current checkout and production frontend assets for configured secret values, common vendor key prefixes, private key blocks, credential assignments and URL literals. All 256 reachable file blobs across eight commits were checked. Assignment candidates were variable references. No credential exposure identified. Pattern checks cannot prove the absence of all secrets. Repeat before sharing, including any new history. Never upload local environment files, logs, generated artifacts, database dumps or browser storage. Rotate any discovered secret before sharing and request separate approval for history changes.

- Password hashing uses bcrypt cost 12. JWT verification restricts algorithm, expiry, issuer, audience and subject. The database supplies current roles. Keep browser session tokens out of caches and scripts from other origins. Caddy limits script origins. The service worker excludes authorization headers and dynamic routes.
- Authentication uses Redis at 20 attempts per 15 minutes per client IP. Ask allows 30/min per IP, chat five per rolling ten seconds per user. Body parsers have route-specific limits from 1 to 16 KiB. Public reads and history have no global ingress throttle. Apply host-level bandwidth and abuse controls for a public launch while preserving assessment clients. Socket origin checks apply when Origin is present. Non-browser clients without it can view public data.
- Error responses and inference diagnostics exclude raw secrets and internal exceptions. React renders text. Only permitted structured choices are accepted. Invalid moderation fails closed. Review third-party processing terms before allowing users to submit personal content. The guest preview depends on browser storage and does not authorize API calls.
- Source, lockfile, five migrations, configuration templates, Docker files, test scripts and documentation are present. The checkout had no Git remote or separate license. No public repository, deployment URL, production secrets, account activation or submission were created. Before publishing, confirm the original rubric, intended visibility and licensing, review the diff including new files, restrict deployment access, verify off-host backups and perform a real phone and public HTTPS/WSS smoke check.

Suggested repository description — Live simulated T20 cricket with durable WebSocket replay, transactional predictions, moderated fan chat, grounded AI and an offline PWA.

Suggested commit — `feat: harden production deployment and verify Krikbuzz Live release readiness`
