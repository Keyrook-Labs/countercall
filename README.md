# CounterCall v1.18.0

**VALORANT & Game Changers Operator Profiler, Utility-to-Op Sync, 60-Second Tactical Timeout Mode, Anti-Op Counter-Utility Whiteboard, Self-Scout Workbench, and 10-Tool JetBrains Junie MCP Server for Cloud9 Coaches.**

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Zero--Login%20Preview-00AEEF?style=flat-square)](https://keyrook-labs.github.io/countercall/)
[![Category 1](https://img.shields.io/badge/Cloud9%20x%20JetBrains-Category%201%20VAL%2FGC-FF4655?style=flat-square)](https://cloud9.devpost.com/)
[![JetBrains Tools](https://img.shields.io/badge/Built%20with-JetBrains%20Air%20%2B%20Junie%20MCP-6B57FF?style=flat-square)](AI_SHOWCASE.md)
[![Tests](https://img.shields.io/badge/Tests-430%20Passing-2DD4A8?style=flat-square)](#run-tests)
[![Spatial Honesty](https://img.shields.io/badge/Spatial-Cast%20Origin%20%2B%20Aim%20Ray-E5A93C?style=flat-square)](docs_dev/METHODOLOGY.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-334155?style=flat-square)](LICENSE)

> **Try immediately (0 login, 100% synthetic demo):** **[https://keyrook-labs.github.io/countercall/](https://keyrook-labs.github.io/countercall/)**
>
> [30-Second Judge Fast-Path](JUDGE.md) · [Best AI-Powered Workflow Story](AI_SHOWCASE.md)
>
> **Built for Cloud9 × JetBrains: Sky's The Limit 2026 (Category 1: VALORANT / Game Changers)** — unifying both featured blueprints (*Utility Placement & Ability Analysis Engine* + *Operator Tendency & Sniper Profiler*) with **Tactical Timeout Mode**, **Anti-Op Counter-Utility Whiteboard**, **2D Round Replay**, and strict **out-of-sample walk-forward validation**.

## Visual Showcase

| Scout + 1-Click `Counter in Execute Lab →` | Priority-Tiered Utility Filter Pill Strip |
| :---: | :---: |
| ![CounterCall Scout on synthetic Lotus with held-out walk-forward evidence, Operator perch and above-the-fold Counter in Execute Lab CTA](docs_dev/screenshot-scout.png) | ![CounterCall v1.15.0 Priority-Tiered Utility Filter Pill Strip on Haven Attack](docs_dev/screenshot-utility-pills-v115.png) |
| Synthetic Empirical-Bayes walk-forward evidence, Wilson 95% CIs, and 1-click jump straight into Execute Lab. | Single-click tactical filter strip (`Top 10 · Setups · Smokes · Flashes · Recon · Stall`) with live per-tier counts. |

| Execute Lab Optimizer (`≤450 cr` ROI) | 60s Tactical Timeout + Graphic Map Pool Matrix |
| :---: | :---: |
| ![CounterCall Execute Lab Plan A vs optimized Plan B counter-utility safety delta](docs_dev/screenshot-optimizer-v110.png) | ![CounterCall 60s Tactical Timeout with live clock, checked callouts and Export Pack](docs_dev/screenshot-timeout.png) |
| Auto-pins Plan A vs deterministic counter-utility Plan B (`+22 safer · 200 cr · +11.0 safety/100cr`, `0.000` Python↔TS parity). | 3-phase countdown, graphic round-state Op-risk gauges (`LIFT`), Pool veto matrix (`OP THREAT / BAN RISK`), and A4 Coach Binder. |

**Shareable coach view:** every view syncs to the URL (`?team=SYN-AUR&map=split&side=defender&bucket=eco`), and **Copy view link** next to **Copy brief** puts that permalink on the clipboard for Discord. Unknown teams, maps, sides or buckets fall back to the defaults, and the `#/dossier` hash route is left untouched.

---

## Wave 36 · Ten live JetBrains Junie MCP tools

[Junie’s project configuration](.junie/mcp/mcp.json) launches the [standard-library JSON-RPC server](engine/mcp_server.py) over stdio. No MCP SDK or running HTTP service is required. The default `auto` mode prefers an existing local cache. For the same synthetic teams as GitHub Pages, choose either command from the repository root.

```sh
COUNTERCALL_MODE=synthetic .venv/bin/python -m engine.mcp_server
COUNTERCALL_MODE=synthetic .venv/bin/python engine/mcp_server.py
```

| Tool | What to send | What to inspect |
| --- | --- | --- |
| `countercall_overview` | `{}` | Mode, map list, indexed team count and sample team IDs |
| `countercall_scout_team` | Optional `team_id`, `map`, `side` | Leading Operator spots and counter cards, default Lotus defense |
| `countercall_map_pool` | Optional `team_id`, `vs_team_id` | Played maps, side rates, Wilson intervals and comparison evidence |
| `countercall_stress_test` | `waypoints_uv` with at least two points, optional `counter_utilities` | Scored hazards, credit and the exact safety formula |
| `countercall_optimize_plan` | Same route, optional `budget_credits` (200–1,000, default 450) | Smoke/Flash placements, cost and safety gained per 100 credits |
| `countercall_self_scout` | Optional `own_team_id`, `opponent_team_id`, `map`, `side` (our Lotus attack by default) | Readable Operator perches, setups, adjustments, later repeats and opposite-side Op-rate delta with Newcombe 95% CI |
| `countercall_timeout_pack` | Optional `team_id`, `map`, `side` (scouted Haven defense), integer `budget` (0–1,000, default 450) | Full-buy 60s script, all nine round states, optimized route and `discordBrief` under 2,000 characters |
| `countercall_defensive_playbook` | Optional `team_id`, `map`, `side` | Complete map defensive playbook with Wilson 95% CIs, Op-sync support utility timings, split-half adaptation and counter-strat pack |
| `countercall_compare_teams` | Optional `team_a`, `team_b`, `map` | Head-to-head Op-rate Newcombe 95% CI delta, perch overlap and map-pool veto edge |
| `countercall_verify_parity` | Optional `team_id`, `map`, `side` | Live deterministic solver check, Wilson interval validation and golden fixture verification |

The two route tools also accept `team_id`, `map`, `side` and `execute_pace_sec` (3–95, default 18). The team tools default to the first indexed team. Self-Scout prefers an indexed own squad and picks a distinct opponent. Pass both IDs for a specific matchup.

**Try the new tools in Junie** with these JSON arguments.

- `countercall_self_scout` with `{"own_team_id":"SYN-GC","opponent_team_id":"SYN-AUR","map":"lotus","side":"defender"}` reproduces the C Bend read in the [judge walkthrough](JUDGE.md). **READABLE BY OPPONENT · BREAK HABIT** requires at least four opportunities, appearances in two series and both observed share and Empirical-Bayes next-series score at or above one third.
- `countercall_timeout_pack` with `{"team_id":"SYN-AUR","map":"haven","side":"defender","budget":450}` ranks the same presets as Timeout at an 18s pace, then optimizes the safest route. It calls A Long with a 200 cr smoke. The score moves **71 → 84.5**, or **+6.8 safety/100cr**. At zero budget the same route keeps its baseline and ROI is null. A **LIFT** flag requires the round-state Wilson lower bound to exceed the map-side baseline.

For the FastAPI interface, run [all nine JetBrains HTTP Client requests](requests/countercall-api.http) in sequence against the **CounterCall API** run configuration. The requests discover team IDs and a played map before checking report, matchup, timeout, stress-test and benchmark responses.

## Utility Pills and Graphic Pool Veto Matrix

- **Priority-Tiered Utility Filter Pill Strip (`v1.15.0`).** Replaces buried `<select>` dropdowns in `TacticalMap` with a single-click tactical pill strip (`Top 10 · Setups · Smokes · Flashes · Recon · Stall`) with live per-tier counts and automatic disabled states for zero-count tiers.
- **Unclipped Centered Topbar Map Strip & Graphic Veto/Op-Threat Pool Matrix (`v1.13.0`).** Auto-centered map strip with `<` / `>` scroll controls at `1280×800`, plus **`OP THREAT` / `BAN RISK` / `TARGET` / `CONTEST`** badges and 50%-ticked **Round WR bars** in the Pool modal.

![CounterCall v1.15.0 Priority-Tiered Utility Filter Pill Strip on Haven Attack at 1280×800](docs_dev/screenshot-utility-pills-v115.png)

![CounterCall v1.13.0 Pool Matrix displaying OP THREAT veto cues, Round WR bars with 50% mid-ticks, and DEF/ATK Wilson 95% CI whiskers](docs_dev/screenshot-pool-v113.png)

## What's new in v1.10.0

- **1-Click Budget-Bounded Counter-Utility Optimizer (`Optimize (≤450 cr)`).** `optimizeCounterPlan()` enumerates valid 1- and 2-piece Smoke (`200 cr`) and Flash (`250 cr`) counter placements across all scored Operator perches along the active route using the exact golden-pinned scorer, strictly rejecting redundant second placements and breaking safety ties by lowest credit spend. Clicking **Optimize (≤450 cr)** automatically pins the unmitigated baseline route as **Plan A** and applies the optimal counter plan on **Plan B** with instant credit efficiency (`+Δ safety`, `safety/100cr`), ready to hand off straight into **60s Timeout** and the **A4 Coach Binder**.

![CounterCall v1.10.0 Execute Lab on synthetic Haven defense after 1 click on Optimize (≤450 cr): auto-pinned Plan A baseline (54 safety) vs optimal counter Plan B (76 safety, +22 safer, 200 cr · +11.0 safety/100cr, 46 raw − 22 credit = 24 penalty)](docs_dev/screenshot-optimizer-v110.png)

## What's new in v1.9.0

- **Counter-utility economy.** Execute Lab and 60s Timeout show reference spend (200 credits per smoke and 250 per flash) and safety gained per 100 credits against the same route without utility. On synthetic Haven defense, the C Long smoke costs **200 cr** and gains **+11.0 safety per 100 cr**.
- **One pin from Execute Lab to print.** Send the plan to 60s Timeout to carry its cast cues, safety lift, spend and comms into the Markdown Export Pack, the Discord brief and the matching A4 Coach Binder page. The pin survives a binder reload in the same browser tab.

![CounterCall v1.9.0 Printable A4 Coach Binder (#/dossier) showing the live PINNED ANTI-OP EXECUTE banner handed off from Execute Lab → 60s Timeout: B Main Hit T+18s, Safety 70.5 (+17.5 with utility), 200 cr · +8.8 safety/100cr, T+14.1s Smoke LoS Block B Upper, and headset Comms call](docs_dev/screenshot-binder-execute-v19.png)

## New in v1.8.0 · Wave 15

- **Execute Lab → 60s Timeout Live Handoff & 1-Click Comms Call.** Craft an Anti-Op counter-utility execute on the whiteboard (Smoke LoS Block + Flash Window), then press **Send to 60s Timeout** to pin the exact timestamped cast sequence (`T+14.9s Smoke LoS Block C Site · blocks LoS (10w + 12z)`), raw→credit→net arithmetic (`46 raw − 22 counter credit = 24 net penalty`), and Plan B safety delta (`+22 safer`) straight beneath the live 60-second Timeout Clock — or press **Copy Comms Call** for a single-line Discord/headset script.

![CounterCall v1.8.0 60s Timeout with pinned Anti-Op Execute Lab handoff on synthetic Haven: Safety 76 (+22 safer), 46 raw − 22 counter credit = 24 net penalty, T+14.9s Smoke LoS Block C Site cue, and 1-click Copy Call / Edit in Execute Lab](docs_dev/screenshot-timeout-handoff-v18.png)

## New in v1.7.0 · Wave 14

- **Anti-Op Counter-Utility Whiteboard.** In Execute Lab, choose **Counter Top Op Wedge** to place a counter on the highest remaining scored wedge. Choose **Smoke LoS Block** or **Anti-Op Flash Window** and click a perch to toggle it, or click a map spot to place it. The active route holds two placements. Edit each start time or adjust the hit pace to see when a crossing falls outside the window.
- **Smoke and flash on the map.** A 12-second smoke uses a disc with a radius of 4.2% of map width. When the center projects between the perch and crossing and the disc intersects that line, the wedge penalty becomes zero during the smoke window. The perch zone penalty is halved if its closest approach is also within that window. A two-second flash halves the targeted wedge at a crossing inside its window. Active smoke takes precedence. Arrival and placement times use the same inclusive millisecond clock in both scorers.
- **Compare the same route with and without utility.** Pin baseline Plan A, then place a counter on Plan B. On synthetic Haven defense, **C Long** goes from **54 → 76 safety** after smoking **C Site**. The original eight scored hazards stay fixed for the arithmetic `46 raw − 22 counter credit = 24 penalty`. Pinned and swapped plans carry their own placements.

## New in v1.6.0

- **Self-Scout Tactical Map.** Plot our readable Operator perches and opening casts beside the opponent’s leading perch and paired opening cast on the complementary half. The map uses the same calibration as Scout and Execute Lab. Select a habit card or its marker to inspect the recorded aim, round count and evidence.
- **Watch Round in one click.** A habit cites up to three timed evidence rounds. When the round is available from our squad’s half, **Watch** opens its 2D replay paused two seconds before the recorded anchor, or at T+0s for an earlier anchor. **Back to Self-Scout** restores the matchup and selected habit. On the featured Lotus route, select **C Bend Op perch** and choose **Watch S4 · R4 (T+10.4s)** to land at **T+8.4s**.

[Open the synthetic Lotus matchup and audit](https://keyrook-labs.github.io/countercall/?team=SYN-AUR&map=lotus&side=attacker&view=self-scout&own=SYN-GC)

## New in v1.5.0

- **Self-Scout Predictability Audit.** Choose your squad and see the most readable Operator perch, opening setup and utility origin on the opposite half of the selected opponent. Each habit shows its round and series sample, Wilson 95% CI, aim coherence, next-series Empirical-Bayes score, and an adjustment. **READABLE BY OPPONENT · BREAK HABIT** requires at least four opportunities, appearances in two series, and both observed frequency and blended score at one in three or higher.
- **Head-to-Head Matchup Delta.** Compare both teams’ Op buy rates using a Newcombe 95% difference interval, see the opening utility timing gap, and make three calls to exploit an opponent habit, deny their Op-sync, and break your own leading habit.
- **Coach handoff.** **Our Own Predictability Watch** is included in the Markdown pack and the 2,000-character Discord brief when the squad has a report. The Coach Binder retains its A4 landscape layout. `view=self-scout` opens the audit directly and `own` selects a squad by ID. The demo and local GRID modes share the report and scoring code.

![CounterCall v1.6.0 Self-Scout Predictability Audit with Interactive 2D Tactical Map, Watch Round replay chips, and Head-to-Head Matchup Delta on synthetic Lotus: C Bend Op perch flagged READABLE BY OPPONENT (88% next-series score, 15/17 Op rounds, Wilson 95% CI 66–97%), plotted live with aim wedges beside Aurora Red GC's tendencies and Newcombe 95% Op-rate delta (+18.8 pp)](docs_dev/screenshot-selfscout.png)

## New in v1.4

- **Team history blended with map meta (Empirical Bayes).** Each prediction now shrinks the team's earlier picks toward the league's on that map-side: `w × team share + (1 − w) × league share`, with `w = n / (n + K)` for `n` earlier picks. `K` is the Bühlmann–Straub ratio of a team's series-to-series variance to the variance between teams, re-estimated from strictly earlier series for every prediction. On the corpus the blend matches map meta on Operator spots (60.0% vs 59.9%, team history 52.8%) and beats both on opening utility (89.7% vs 87.5% team history and 86.7% map meta). Scout, Methodology, the Coach Binder and the scouting pack show chance, team, meta and blend on the same held-out series.
- **Operator aim wedges are scored.** A route that walks into a perch's recorded aim wedge now carries its own penalty: 10 with three or more agreeing recorded aims, 6 with two, ×0.7 outside the perch's timing window, on top of any distance penalty. It is itemized like every other hazard, so the score still adds up (`100 − 47 = 53`). Python and TypeScript clip each route segment against the drawn sector with the same arithmetic.
- **Parity on whole results.** The shared golden fixtures now assert every field of a result, strings included. During development a randomized cross-check of demo routes caught `hypot` differing in the last bit between Python and JavaScript; with `sqrt` in both, 21,803 routes agreed on every field.
- **Default view.** With wedges scored, the first compare click reads **+39 safer**, and all 54 demo map-sides still read *safer*.

## New in v1.3

- **Chance is weighted like the hits.** The corpus benchmark averaged chance once per team-map cohort and hits once per held-out series. Both now use the same held-out series. Chance moves from 39.2% to 40.1% for Operator spots and from 43.5% to 39.8% for opening utility.
- **Op-sync timing says where it came from.** A teammate cast pairs around the sniper round's anchor time, which is not always contact: it is the sniper's own ability cast for 27.9% of cast–sniper pairings in the local corpus, and a 12s fallback for 4.9%. Scout cards, the map hover card, the scouting pack and the brief show how many rounds are contact-timed, and the dossier marks mixed setups †.
- **Score arithmetic that holds on the floor.** The Execute Lab prints `100 − 42 = 58`, or `max(5, 100 − 104) = 5 (floor 5)` when the floor applies, with the penalties behind the total. Plan A and Plan B each show theirs.
- **The 60s Timeout tab opens on the live map.** A running replay closes, as it does for the Execute Lab, and changing map or side resets the hit pace to 18s.
- **Copy brief fits one Discord message.** Above 2,000 characters it drops the timing detail lines first, then whole lower-priority items, and notes any calls or counter-calls it left out. The dossier's Discord brief has the same limit.

## New in v1.2

- **The first compare click reads safer.** **Compare Default vs Alternate** now scores every preset at its own pace and puts the safer route in Plan B. If another preset route beats the open one, the lowest-exposure preset becomes Plan B. If the open route is already safest, the most exposed preset becomes Plan A. Ties go to the earlier preset card, and a line on the card says which case applied. From the default route, v1.1 read *riskier* on 34 of the demo's 54 map-sides and *tied* on 8; with v1.2 all 54 read *safer*, and the default view read **+45 safer** (A Main → B Main). **Compare Alternate**, **Swap A ↔ B** and manual pinning work as before.
- **Timeout check-off list.** Tick each of the three clock callouts once you have said it, and it is stamped with the time left (`called at 0:42 left`). Ticks are kept per team, map and side, and a line that changes (another round state or hit pace) starts unticked. **Export Pack (.md)** and **Copy brief** list what was called, with the evidence behind each line at that moment. **Clear checks** empties the list; resetting the clock does not. The list is held in the browser tab and is lost on reload.

## New in v1.1

- **Plan A vs Plan B in the Execute Lab.** **Pin as Plan A** keeps a route on the map as a dashed ghost under the live one (Plan B). The card shows the exposure delta (`+19 safer`, `−32 riskier` or `0 tied`), the Operator zones and utility that Plan B avoids or adds, the pace shift, the Op aim wedges each route enters, and the sample, Wilson 95% CI and walk-forward record behind the leading hazard. The delta is Plan B's safety score minus Plan A's, from the same golden-pinned stress-test. **Compare Default vs Alternate** sets up a comparison in one click, then **Compare Alternate**, **Swap A ↔ B** and **Clear Plan A** work on it. Changing team, map or side drops Plan A.
- **Matchday scouting pack.** **Export Pack (.md)** on the 60s Timeout panel and the dossier downloads `countercall-<team>-<map>.md`: both sides' samples and intervals, walk-forward against chance and league map meta, early vs recent series, Operator and opening utility hazards, timeout counter-calls, and the pinned A/B comparison if there is one. Values from data are escaped, so they cannot ping `@everyone`, break a table or become a link. Discord does not render tables and caps messages at 2,000 characters, so attach the file there.

## New in v1.0

- **Unique replay labels.** Each replay carries its series tag (`S1` is the oldest series on that map and side), so two R16s against the same opponent read `S1 · R16 vs Stratos Nova GC · Op` and `S2 · R16 vs Stratos Nova GC · Op`. In v0.9, 27 of the demo's 54 map-sides listed identical labels.
- **Adaptation delta (early vs recent).** With four or more series, the Scout panel and the dossier split them by date and compare the two halves: Op buy rate in percentage points (5 or less reads as *steady*), whether the #1 sniper perch *held* or *shifted*, `n` and a Wilson 95% CI for each half, and whether the Op change clears sampling noise. A new perch seen in only one recent series is flagged. It is plain counting, with no model. The default view reads Op rate **steady** (35% → 30%, 20 rounds each) and #1 perch **shifted** (A Door 3/7 → A Stairs 3/6, from S3 alone).
- **Dossier fit.** v0.9 ran two dossier pages 5px past the footer line and two tables 1px past their column. All 27 demo dossier pages now fit.

## New in v0.9

- **Walk-forward scores in the zero-login demo.** Aurora Red GC and Helios Five now play four series on each of their primary maps, with a few scripted changes of look, so the last two series are predicted from the earlier ones and some predictions miss. The default view (Aurora Red GC, Lotus defense) reads **Op spot 1/2** (95% CI 9–91%, chance 50%) and **Utility 2/2** (34–100%, chance 58%). The Scout pill shows hits, interval, chance and series count, and the dossier scores both sides.
- **Operator wedges on both sides of the first-click dossier.** Pressing **Dossier** with no query string opens Lotus, Ascent and Haven, each with defense and attack aim wedges.
- **Replay markers no longer cover each other.** They stack in three lanes with a stem to their exact time, and slide sideways only when all lanes are full.
- **Walk-forward leak fixed.** In the report's utility test, a series whose first recorded cast came after 20s could be listed more than once and scored against itself. Each series is now listed once. The corpus benchmark below was computed separately and did not have this fault.

## New in v0.8

- **Coach Binder (`#/dossier`).** One A4 landscape page per map. The defense and attack minimaps draw the Operator's recorded aim as a wedge (only where at least two aims are within 20° of each other) and letter up to three paired setups. The side column holds up to three voice callouts with sample size and Wilson 95% CI, the timeout Op probability table, walk-forward repeatability and the Op holders.
- **Replay event seek.** Every recorded cast, kill and plant is a marker on the round clock. Clicking one jumps to 1.5s before it, and a strip on the map names the live event and counts down to the next.
- **Walk-forward status on the Scout panel.** It shows the team's next-series hit rate against chance, falls back to a labelled league score, or says why there is no score. Scoring needs three series on a map-side.

---

## Why CounterCall?

During a 60-second tactical timeout or pre-match prep, coaches cannot read 40 disconnected spreadsheets. They need **instant matchday decisions** backed by sample sizes and out-of-sample repeatability:

1. **Where does their Operator anchor — and when can they afford it?**
   Tracks every `operator`, `outlaw`, and `marshal` round by player, agent, economy threshold (median & P25 team loadout), first-kill / first-death rate, Wilson 95% confidence interval, and clustered engagement callouts.
2. **Which teammate utility sets up that Operator peek (`Op + Utility Sync`)?**
   Uses GRID's `val-ability-supplements` (3D caster position and aim direction at cast time) to find recurring teammate casts within `±6.5s` of each sniper round's anchor time, plus `0–15s` opening casts when the anchor is at or before `22s`. The anchor is the sniper's first kill, else first damage, else their first own ability cast or death, else 12s. Only kill, damage and death anchors are contact-timed, and each Op-sync read shows how many of its rounds are.
3. **What is the exact 15-second Tactical Timeout voice call for *this* round state?**
   Switches across 9 economy & momentum buckets (`Full Buy`, `Half / Force`, `Eco`, `Pistol`, `After Loss`, `After Win`, `Late / Clutch`, `Op Saved Prev`, `All Rounds`) with inline Wilson CI whiskers, firing a High-Op Alert only when the 95% CI lower bound strictly clears the map baseline (never over-reacting to thin samples).
   A **60s Tactical Timeout Clock** (`Start 60s Timeout` / `Pause` / `Reset`, keys `T` / `R`) paces the talk in three phases: **`00–15s · OP ALERT`** (Op read for the bucket with `n` and Wilson CI, plus the median Op-buy loadout), **`15–35s · UTILITY COUNTER`** (the most frequent paired teammate cast to bait or break, with its share of Op rounds and `n`), and **`35–55s · EXECUTE CALL`** (the lowest-exposure preset route at the current hit pace, scored by the same heuristic as the stress-test). The clock turns amber in the final 10s, the live phase's callout is spotlighted on the map, and each callout can be ticked off as it is said.
4. **Will our planned site execute run straight into their sniper or sentinel traps (`Execute Stress-Test`)?**
   Click directly on the minimap (2–8 draggable waypoints) or fire a 1-click preset execute at any hit pace (`T+3s..T+90s`) on the unified **Round Clock (`0–100s`)** to compute a deterministic integer **Exposure Index (heuristic)** with hand-checkable arithmetic (`100 − 47 = 53`, or `max(5, 100 − 104) = 5 (floor 5)`), per-segment exposure coloring, and bit-for-bit Python ↔ TypeScript parity verified by shared golden fixtures.
   **Simulate Execute** moves a squad marker along the route in step with the Round Clock; each hazard pulses on the map and lights its penalty row as the squad meets it. **Operator sightline wedges** show where the holder actually aimed from each perch (Op kill lines and cast views, `n/total` on every wedge, direction only), and walking into one is scored.
5. **Where across their entire map pool is their Operator most dangerous — and can we print it for matchday?**
   Includes the **Map Pool Op-Threat Board** (`GET /api/map-pool`, `⇧P` sortable matrix with Newcombe 95% difference CIs and explicit *"Maps played, not veto picks"* honesty) plus the **Printable A4 Landscape Coach Binder (`#/dossier`)** with dual-side minimaps, timeout CI tables, Discord brief and view-link copy, and an automatic synthetic-demo watermark in 0-login mode.
6. **Will that habit actually repeat in the next series?**
   Every team-map view and corpus-wide benchmark runs **chronological walk-forward validation**: predicting the next unseen series strictly from earlier series, and scoring team history, league map meta and their Empirical-Bayes blend against series-weighted chance on the same held-out series.
7. **Have they changed lately?**
   With four or more series on a map-side, the **Adaptation delta** compares early and recent series: Op buy rate and #1 sniper perch, with sample sizes and intervals for both halves ([method](docs_dev/METHODOLOGY.md#7-adaptation-delta-early-vs-recent-series)).

---

## Architecture

![CounterCall Architecture](docs_dev/architecture.svg)

---

## Measured Corpus Benchmark (All 817 Valid GRID VALORANT Series)

Reproducible on your local clone of `cloud9esports/stl-hackathon-2026-grid-starter` with `python -m engine.ingest && python -m engine.benchmark`.

**Walk-forward: did one of the top-2 picks show up in the team's next series?** Every column scores the same held-out series, and every pick uses strictly earlier series only.

| Held-out next series | Series-weighted chance | Team history only | League map meta only | **CounterCall blend** |
|---|---|---|---|---|
| **Operator spot** (1,262 series, 470 cohorts) | 40.1% | 52.8% (666) · CI 50.0–55.5% | 59.9% (756) · CI 57.2–62.6% | **60.0% (757)** · CI 57.3–62.7% |
| **Opening utility** (4,165 series, 1,146 cohorts) | 39.8% | 87.5% (3,645) · CI 86.5–88.5% | 86.7% (3,612) · CI 85.7–87.7% | **89.7% (3,737)** · CI 88.8–90.6% |

- **Operator spots:** team history alone trails map meta by 7.1 pp. The blend learns that team habits add little beyond the map (median team weight 8%) and closes the gap: 194 series that only the blend hit against 103 that only team history hit, and 36 against 35 versus map meta.
- **Opening utility:** team habits matter more (median team weight 61%), and the blend beats both sources: 143 against 51 versus team history, 315 against 190 versus map meta.
- **The prior strength is not tuned.** `K` is estimated before each series (median 105 earlier picks for Operator spots, 144 for utility). As a cross-check only, pinning `K` to 2, 8, 32, 128 or 512 beats team history alone on both habits (Operator 55.8–60.1%, utility 88.0–89.7%); `python -m engine.benchmark` prints it as `blendPriorStrengthSensitivity`.

| Metric | Measured Result | Notes |
|---|---|---|
| **Corpus Coverage** | **817 valid series** · **160 teams** · **81,270 team-rounds** | VCT Americas, Masters Toronto, & all Game Changers splits (2025–2026) |
| **Spatial Ability Casts Joined** | **1,012,110** casts | Exact `grid_event_id` join to `val-ability-supplements` (cast origin + aim ray) |
| **Sniper Rounds Profiled** | **19,352** sniper rounds (Operator / Outlaw / Marshal) | Plus **14,090** indexed 2D round replays |
| **Op-Sync Timing Source** | **67.2%** of 48,639 cast–sniper pairings are contact-timed | 27.9% are timed on the sniper's own ability cast and 4.9% on the 12s fallback · 22.6% pair only through the opening window |
| **Interactive Query Latency** | **~15 ms median** repeat report · **0.1–0.2 s median** first view of a map-side, which reads the league once for the blend · **1.82 ms median** map pool | Live SQLite-backed FastAPI generation on Apple Silicon |
| **Full Corpus Ingest** | **262.6s** · **~3.8× speedup** | Compared with ~16.5 min extrapolated from the previous ingest rate |

### Reading a local report

In the local Haven defense sample, the team bought an Operator in 30 of 81 rounds across eight series (37%, Wilson 95% CI 27–48%). Its round win rate was 47% with an Operator (Wilson 95% CI 30–64%) and 39% on non-Operator full buys (19–64%). The overlap leaves the win-rate difference uncertain. Keep player-specific scouting and match identifiers in the local workbench.

---

## Spatial Honesty & Strict GRID License Compliance

- **Never fabricates landing spots:** Per GRID's ability supplement contract, coordinates represent exact **caster position + unit aim direction ray at cast time**. Placeables (`trapwire`, `spycam`, `turret`, `alarmbot`, `trademark`, `rendezvous`, `sonic-sensor`, `shear`) are clearly separated from projected utilities, with circular aim coherence `R ∈ [0, 1]` displayed on every cluster.
- **Zero GRID data in this repository:** Raw `.zst`, `.jsonl`, `meta/`, and derived `.sqlite` files are strictly gitignored and kept outside the repository (`STL_DATA_DIR`).
- **Dual-mode architecture:**
  - **Zero-Login Static Web Demo (`docs/`):** Powered 100% by `engine/synthetic.py` (invented teams, players, and synthetic rounds, guarded by automated license tests in both `pytest` and `vitest`).
  - **Full Local Coach Mode:** Point `STL_DATA_DIR` at your local clone of `stl-hackathon-2026-grid-starter` to analyze all 817 real pro series.

---

## Quick Start (Local Real GRID Mode)

### 1. Clone the official GRID dataset alongside this repo (never inside it)
```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git ../stl-hackathon-2026-grid-starter
cd ../stl-hackathon-2026-grid-starter
git sparse-checkout set meta val val-ability-supplements
```

### 2. Install & build the local analytics index
```bash
cd ../countercall
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# Ingest all 817 valid VALORANT series into gitignored .cache/countercall_grid.sqlite (~3.5–4.5 min, multi-core)
STL_DATA_DIR=../stl-hackathon-2026-grid-starter .venv/bin/python -m engine.ingest

# Run reproducible corpus benchmark
.venv/bin/python -m engine.benchmark
```

### 3. Build frontend & launch workbench
```bash
cd web && npm install && npm run build && cd ..
.venv/bin/uvicorn engine.api:app --host 127.0.0.1 --port 8090
# Open http://127.0.0.1:8090
```
*(No GRID data cloned yet? Running `uvicorn engine.api:app` automatically falls back to the built-in synthetic league demo.)*

---

## Run Tests

**Wave 36 verified 430 passing tests** across 158 pytest tests (including 60 in `tests/test_mcp_server.py`) and 272 Vitest tests in 24 files. Both stdio launch modes list and execute all ten tools.

The suites check complete Python/TypeScript result parity for smoke and flash, the map and A/B workflow, replay evidence, walk-forward isolation, the pinned execute in exports and the binder, and the public GRID license boundary.

```bash
.venv/bin/pytest -q
cd web
npm run typecheck
npm test
npm audit --omit=dev
```

To rebuild the zero-login demo from the repository root:

```bash
.venv/bin/python -m engine.export_demo
cd web
npm run build
npm run build:pages
```

---

## Documentation & JetBrains Workflow

- **[JUDGE.md](JUDGE.md)** · Open the featured Self-Scout matchup and follow the coach calls.
- **[AI_SHOWCASE.md](AI_SHOWCASE.md)** · Follow the prompts, bugs and verification from counter-utility scoring through the Wave 32 Junie workflow.

- **[`docs_dev/METHODOLOGY.md`](docs_dev/METHODOLOGY.md)** — Statistical formulas, GRID caveat handling, Op+Utility sync algorithm, and walk-forward validation design.
- **[`docs_dev/JETBRAINS_AI_WORKFLOW.md`](docs_dev/JETBRAINS_AI_WORKFLOW.md)** — **Bonus Prize (*Best AI-Powered Workflow Story*)**: how JetBrains Air, `.idea/` run configurations, and agentic verification loops built CounterCall and caught real production bugs.
- **[`docs_dev/DEMO_SCRIPT.md`](docs_dev/DEMO_SCRIPT.md)** — 2m45s recording script.
- **[`docs_dev/DEVPOST_SUBMISSION.md`](docs_dev/DEVPOST_SUBMISSION.md)** — Devpost write-up.

---

## Legal Notice

CounterCall is a free, non-commercial hackathon project and is not affiliated with or endorsed by Cloud9 Esports, JetBrains, GRID, or Riot Games. VALORANT is a trademark of Riot Games, Inc. Match data is provided locally via GRID under the Sky's The Limit 2026 Hackathon license and is not redistributed in this repository.
