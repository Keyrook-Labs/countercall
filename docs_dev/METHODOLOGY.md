# CounterCall — Methodology & Statistical Rigor

## 1. The Coaching Problem

VALORANT coaches do not lack raw numbers — they lack **10-second matchday decisions backed by honest evidence**. Existing scouting tools split into two disconnected worlds:

1. **Operator / sniper tables** that list weapon buys without showing *which teammate utilities* actually set up the peek.
2. **Utility heatmaps** that blur cast origins across rounds without testing whether the habit still repeats in the next series.

**CounterCall** unifies both Category 1 blueprints (*Utility Placement & Ability Analysis Engine* + *Operator Tendency & Sniper Profiler*) into a single pre-match and tactical-timeout workbench built specifically for **Cloud9 (VCT Americas)** and **Cloud9 GC (Game Changers)**.

---

## 2. Data Pipeline & Strict GRID Caveat Handling

All analytics stream directly from a local clone of `cloud9esports/stl-hackathon-2026-grid-starter` (`STL_DATA_DIR`), never committing or redistributing GRID data:

- **Session & validity guards:** Every game is filtered through `meta/games.csv` (`session_valid == True` and `finished == True`), excluding the 40 invalidated VALORANT series (including `2855902`). Multi-session feeds (`2855006`, `2890336`) reset state cleanly on `grid-started-feed`, and abandoned/replayed maps are dropped on `series-!started-game`.
- **Exact millisecond spatial joins:** `val-ability-supplements/{seriesId}.jsonl.zst` joins to `player-used-ability` events on `grid_event_id` with `in_grid == true`, retaining exact interpolated 3D caster position `(x, y, z)`, unit aim vector `(vx, vy, vz)`, and movement quality flag.
- **Economy & Sniper detection:** At `round-ended-freezetime` (`includesFullState == true`), every player's inventory, loadout value, remaining credits, and spawn coordinates are captured to detect `operator`, `outlaw`, and `marshal` rounds, along with team average loadout triggers (`pistol`, `eco`, `half_force`, `full_buy`).
- **Callout & Minimap Transform:** World coordinates (centimeters) map to official VALORANT callouts and normalized minimap UV via Riot's canonical transform (`u = y * xMultiplier + xScalarToAdd`, `v = x * yMultiplier + yScalarToAdd`), verified against Spike plant coordinates across all 12 tournament maps.

---

## 3. Spatial Honesty: Cast Origin + Aim Ray (Zero Fabricated Landings)

Per Cloud9's explicit caveat in the hackathon brief: GRID's ability supplement records **where the player stood and where they aimed at the exact cast moment — never where a thrown projectile landed**.

Rather than inventing noisy ballistic landing estimates, CounterCall:
1. Clusters **cast origins** in world centimeters using deterministic density-seeded clustering (`radius = 600 cm` for utilities, `850 cm` for Operator engagements) so results never vary across runs.
2. Computes **circular aim coherence** (`R ∈ [0, 1]`, mean resultant length of horizontal unit aim vectors) to distinguish disciplined lineup spots (`R > 0.85`) from reactive casts.
3. Explicitly separates **placeable setups** (`trapwire`, `spycam`, `turret`, `alarmbot`, `trademark`, `rendezvous`, `sonic-sensor`, `shear`) from thrown/projected utilities, rendering directional aim rays rather than fabricated landing circles.

---

## 4. Signature Innovation: Operator + Utility Sync (`±6.5s`)

CounterCall pairs teammate utility casts with each sniper round around one **anchor time**. A cast qualifies within `±6.5s` of the anchor, or in the `0–15s` opening window when the anchor is at or before `22s`. It keeps up to five qualifying casts closest to the anchor. Recurring `(teammate agent, ability, cast callout)` tuples surface as **live tactical tells**.

The anchor is not always a contact time, so every record carries its source (`engine/ingest.py:anchor_source`):

| Source | Anchor | Cast–sniper pairings (local 817-series corpus) |
|---|---|---|
| `contact` | The sniper's first kill; without one, their first damage dealt; without either, their death if it comes before any ability cast | 67.2% |
| `cast` | The sniper's own first ability cast, with no recorded kill or damage | 27.9% |
| `fallback` | `12s`, when nothing is recorded | 4.9% |

A pairing is one teammate cast with one sniper round. Of the 48,639 pairings, 22.6% qualify only through the opening window. `python -m engine.benchmark` prints these counts as `opSyncAnchorMix`.

- A kill replaces an earlier damage anchor, so a `contact` time is not always the sniper's first shot.
- A cast anchor can come late in the round. It is the sniper's first recorded action of any of these kinds, not necessarily an opening cast.
- Operator perches use the same anchors for position and timing. A `fallback` round uses the freeze-time position and a `5s` placeholder time there.
- The Scout cards, map hover card, scouting pack and brief show `contact-timed` counts, and the word is claimed for a whole record only when every round has it.

---

## 5. Tactical Timeout Mode & Interactive Execute Stress-Test

- **Situational Timeout Buckets (`/api/timeout` & embedded in `/api/report`):** Rounds are partitioned across 8 matchday states (`all`, `full_buy`, `half_force`, `eco`, `pistol`, `post_loss`, `post_win`, `late_clutch` for rounds 9–12 and 20+) using previous-round state tracked strictly per game. Each bucket reports exact Wilson 95% intervals for round win rate, Operator probability, Outlaw probability, and first-kill rate, plus median first-kill timestamp, top Operator callouts, and top ≤20s opening tells. Thin buckets (`n < 4`) explicitly warn coaches to rely on the full-map brief instead of over-reacting to noise.
- **Interactive Execute Stress-Test (`POST /api/stress-test` + client parity in `web/src/api.ts`):** Given a planned execute polyline in normalized map UV coordinates (`2–8` waypoints) and target hit pace (`T+3s..T+90s`), CounterCall computes exact point-to-polyline distances and cast aim-ray intersections against four historical threat classes: `OPERATOR_ZONE`, `OP_SYNC_UTILITY`, `PLACEABLE_SETUP`, and `UTILITY_RAY`. The safety score is `100 −` the total of the top eight integer penalties, floored at 5, and the printed arithmetic names the floor when it applies (`max(5, 100 − 104) = 5 (floor 5)`). Penalties produce a transparent `5–100` lane safety score, verdict (`GREEN_LOW_EXPOSURE`, `AMBER_CONTESTED`, `RED_HIGH_EXPOSURE`), and ordered pre-clear checklist — explicitly stating that it measures historical lane exposure rather than guaranteed round outcomes.
- **Operator Sightline Wedges (`operatorSpots[].sightline`):** For each Operator perch, CounterCall collects the holder's recorded directions from the opening phase (`≤35s`): the view vector of ability casts made near the perch in Operator rounds, and Operator kill lines (shooter to victim). The densest group within `±20°` (inside one 2.5× scope view) becomes a wedge spanning the observed extremes (minimum `±5°`). A wedge needs at least two agreeing directions, otherwise none is drawn. The map shows `n/total` on each wedge, and the hover card adds the Wilson 95% interval, the kill/cast split and the series count. Only the direction is recorded: the wedge length is a display choice (the same extent as an aim ray), it ignores walls, and it never changes the exposure score. An Operator penalty comes only from distance: the route passes within 14.5% of map width of the perch. The route note and Plan A vs B card say, for each crossed wedge, whether that perch also costs a distance penalty.
- **Execute Playback:** One squad marker moves along the route at an even pace and reaches the last waypoint at `T+pace`. A hazard is met when the marker first enters the perch's wedge, otherwise at its closest approach to the aim ray or spot. Penalty terms light up in that order and the tally ends on the evaluator's score. Playback does not model defenders, walls, smokes or movement speed.

---

## 6. Statistical Evidence & Out-of-Sample Walk-Forward Validation

Every percentage shown to a coach includes:
- **Sample size (`n` rounds and distinct series count)** and a reliability badge (`HIGH n≥15`, `MEDIUM n≥6`, `LOW n≥3`, `EXPLORATORY n<3`).
- **Exact 95% Wilson score confidence intervals** (`engine/stats.py`) rather than misleading raw percentages on small samples.
- **Chronological Walk-Forward Repeatability:** For every `(team, map, side)` cohort with ≥3 series ordered strictly by `scheduled_start`, CounterCall predicts the top-2 Operator callouts and top-2 opening utility `(ability @ callout)` patterns using **only strictly prior series** and measures exact out-of-sample hit rate on the next unseen series against a random top-2 baseline.
- **Chance baseline:** for one held-out series, the chance that two labels drawn at random from the `k` distinct prior labels include at least one of the `m` that reappear is `1 − C(k − m, q) / C(k, q)` with `q = min(2, k)`. The corpus figure is the mean over **the same held-out series as the hit rate**, so a cohort with more tests weighs more in both. (Before v1.3 the chance figure averaged cohorts equally.)

On Haven defense, Cloud9's observed round win rate was **47% with an Operator** (95% Wilson CI **30%–64%**) and **39% on non-Op full buys** (95% Wilson CI **19%–64%**). The overlap illustrates why CounterCall displays the intervals alongside the point estimates.

---

## 7. Adaptation Delta: Early vs Recent Series

`web/src/lib/adaptation.ts` answers "have they changed?" by counting recorded rounds. It uses no model and predicts nothing; walk-forward (§6) remains the repeatability test.

- **Order and split.** The series of one map-side are ordered by scheduled date (`S1` is the oldest; the replay list uses the same tags). With four or more, the early half is the first `⌊n/2⌋` series and the recent half is the rest, so an odd middle series counts as recent. Below four the view says `needs 4+ series`.
- **Op buy rate.** Op rounds over all rounds in each half, with a Wilson 95% CI. The change is in percentage points, and 5 points or less reads as `steady`. A Newcombe 95% interval for the difference decides between "within" and "beyond sampling noise".
- **#1 sniper perch.** Perches are the clusters drawn on the map, built from the whole map-side sample. In each half the #1 is the perch with the most sniper rounds; it needs at least 2 rounds, and at most two perches may tie. A perch that tops both halves is `held`, otherwise it is `shifted`, or `unclear` when a half has no #1. When the new perch was seen in only one series of the recent half, the view says so.
- **Pooling.** As on the map, perches include Outlaw and Marshal buys when a map-side has fewer than 3 Operator rounds. The Op buy rate always counts Operator rounds only.

---

## 8. Two-Tier Licensing Architecture

To comply 100% with GRID's non-redistribution license while still giving judges a frictionless 10-second test experience:

- **Zero-Login Public Web Demo (GitHub Pages):** Bundled exclusively from `engine/synthetic.py` (invented teams, rosters, and synthetic rounds verified by automated CI license tests — zero GRID IDs or match rows).
- **Full Local Coach Mode:** Point `STL_DATA_DIR` at a local clone of `stl-hackathon-2026-grid-starter`, run `python -m engine.ingest`, and explore all **817 valid VALORANT series (81,270 team-rounds, 1,012,110 spatial ability casts, 19,352 sniper rounds, 160 VCT & Game Changers teams)**.
