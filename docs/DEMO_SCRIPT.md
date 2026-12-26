# Krikbuzz Live · Four-minute demo

Use the [evaluator setup](EVALUATOR_GUIDE.md) first. Start near the beginning of an innings with a test fan signed in. Keep the [verification report](VERIFICATION.md) open in another tab. Check whether moderation is enabled. The italic directions are for the presenter. Use the score and result on screen.

## 0:00–0:35 · Live Matches

_Show the scoreboard, recent deliveries and sequence number._

Hi, I’m going to show you Krikbuzz Live through one prediction, from the moment I place it to the point where the server awards the points.

This is a simulated T20 between India and Australia. You’ll recognize the player names, but the computer generates every delivery. A guest can follow the match for two minutes before signing in. I’m already signed in so we can follow an over together.

## 0:35–1:10 · Predictions

_Point out the eligible over, choose a bucket and submit. If the window changes, select the new target._

I’m picking six to ten runs for the over shown here. Watch what happens to the submit button once the server accepts my pick.

The interesting case is a wide on the very first ball. The legal ball count stays exactly where it was, but someone watching has already learned something about the over. So the prediction window closes on that first attempt. The simulator and the prediction endpoint both lock the same match row to decide which happened first.

## 1:10–1:45 · Scorecard and settlement

_Switch teams in Scorecard, then open My Predictions and Leaderboard. Read the actual result or point out the pending state._

I can switch teams without losing the live feed. Each team’s bowling figures come from the innings where the other team batted.

Back on the prediction, the server counts all runs in the over, including extras. An exact pick earns ten points, a neighboring bucket earns three, and the remaining case earns zero. The closing ball and the points are saved together. The leaderboard starts fresh each time a new match begins.

## 1:45–2:30 · Commentary and Fan Zone

_Show a commentary source label. Ask “Who is currently batting?” and then “How tall is the stadium?”_

Every delivery gets a description immediately from the simulated facts. When a model is available, it can compose a new line from verified phrases. That line replaces the original on the same ball.

There’s a real quota constraint here. At two seconds per delivery we’d need coverage for about forty-three thousand balls a day. Our free budgets can cover roughly three percent at best. That’s why we label the two sources separately.

Now the assistant can identify the batters from the scorebook. When I ask about the stadium’s height, it tells me the data is unavailable.

## 2:30–3:15 · Chat and reconnect

_With moderation available, send “Good over!” Otherwise show the unavailable state. Briefly go offline, then restore the network._

Fan Chat checks messages before saving or sharing them. Redis applies the same five-message limit over ten seconds even if I switch servers. If the moderator can’t reach a decision, the message stays out of chat.

I’ve taken this browser offline. The score on screen is the last one it received. Meanwhile, the simulator keeps playing. When I reconnect, the browser sends the last sequence it applied. The server reads the missing deliveries from PostgreSQL in order, then continues with live play.

## 3:15–4:00 · Evidence and close

_Show the WebSocket results in the verification report._

I tested that recovery with fifty simultaneous clients on one machine. Across four runs, including provider outages and a second server, all two thousand expected messages arrived. We saw no gaps, duplicates or ordering errors. The slowest live delivery took about sixteen milliseconds locally.

Those numbers describe the local test. At a hundred thousand fans, the first limit I’d address is the connection cap on each server. I’d distribute the sockets and test what happens when a whole group reconnects together.

That’s the core of Krikbuzz Live. The match keeps its history, fans can catch up, and the scoreboard keeps moving even when the AI services are down.
