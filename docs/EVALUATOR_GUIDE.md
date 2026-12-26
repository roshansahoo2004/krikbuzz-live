# Krikbuzz Live evaluator walkthrough

Allow about five minutes after setup. The India–Australia T20 uses real player names in fixed selections inspired by the 2024 World Cup squads. **Every score, event and performance is simulated.**

## Start here

Open the [live match centre](https://krikbuzz-matchcentre.duckdns.org) to follow the walkthrough without local setup.

To reproduce the checks locally, follow the [local quick start](../README.md#run-locally). Open [the local match centre](http://localhost:5173) and check [readiness](http://localhost:4000/api/ready). Expect HTTP 200 and `{"status":"ready"}`. The separate [health endpoint](http://localhost:4000/api/health) returns `{"status":"ok"}`.

The quick start disables external inference. Scores, predictions and supported statistical questions still work. For a reproducible chat and AI demonstration without provider credentials, use the controlled Chrome check below.

## Follow one over

1. **Watch as a guest.** In **Live Matches**, note the sequence in the footer and watch the recent balls change. Every attempt advances the sequence. A wide or no-ball adds extras without consuming a legal ball. Select **Highlights**, then return to the full feed.
2. **Make a prediction.** Sign up with a test account before the 120-second preview expires, or use the mandatory dialog afterward. In **Predictions**, choose the eligible over and submit once. If the window closes, refresh the target and choose again. The first attempt locks the over, even if illegal.
3. **Inspect both teams while the over plays.** Open **Scorecard**, switch between India and Australia and compare the bowling figures with the opposing innings. Before a side bats, its XI should show unavailable batting figures as dashes. Check the current over in **Match Statistics**.
4. **Check settlement.** Compare **My Predictions** with **Leaderboard** in the same match cycle. Exact, adjacent and other buckets earn 10, 3 and 0 points. A shortened final over counts its actual runs. An unplayed over is void.
5. **Check grounding and moderation.** In **Fan Zone**, ask “Who is currently batting?” followed by “How tall is the stadium?” Expect player names for the first and an unavailable-data response for the second. With moderation enabled, send a harmless message and check a second viewer. With moderation unavailable, an ordinary send returns 503 and stays out of public history.
6. **Check recovery.** In Chrome DevTools, set Network to Offline for several deliveries, then restore connectivity. Look for the offline status, a return to Live and a higher sequence without repeated balls. Use the production PWA check for a full offline reload.

## Reproduce the evidence

From the repository root with local PostgreSQL, Redis and Chrome available, use a fresh PowerShell session. The browser harness uses a disposable database schema and controlled model responses. Use development services only.

```powershell
npm.cmd test
npm.cmd run build
$env:COMMUNITY_FLOW = "1"
try { node --env-file=backend/.env scripts/browser-check.mjs }
finally { Remove-Item Env:COMMUNITY_FLOW }
```

The community check covers approved chat, HTTP 422 and 429, reconnect, grounded answers, commentary updates and three summary highlights. The [verification report](VERIFICATION.md) includes the PWA, guest timer, outage and load commands.

## How to interpret the results

- **283 tests passed** in the Phase 8 run. Four local 50-client runs delivered 2,000/2,000 expected frames, including 40 replayed frames. Maximum live latency was 15.989 ms on one machine. No public network or 100,000-user test was performed.
- **AI commentary is partial.** The sampled database held 1,260 AI-enhanced balls out of 18,668 (6.75%). The free-tier budget supports at most 3.06% of a continuous two-second feed under the documented assumptions. Check the source label on each line.
- **Device limits.** Chrome received real background push events. OS banner visibility, installation and physical microphone input remain unverified. Speech tests used browser mocks.

[Requirement matrix](TRACEABILITY.md) · [API contract](API_CONTRACT.md) · [Scaling analysis](SCALABILITY.md)
