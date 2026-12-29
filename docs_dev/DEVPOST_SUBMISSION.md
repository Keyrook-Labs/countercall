# Devpost submission (paste-ready)

**Category:** 1, VALORANT tactical scouting (VALORANT / Game Changers)
**Bonus:** Best AI-Powered Workflow Story
**Demo:** https://keyrook-labs.github.io/countercall/ (no login, synthetic data)
**Repository:** https://github.com/Keyrook-Labs/countercall (MIT)
**Tagline:** Operator tendencies, utility tells and timeout calls for Cloud9 coaches, with the evidence attached.

---

## Inspiration

A tactical timeout lasts 60 seconds. A coach needs to know where the Operator is likely to be, what utility tends to come with it, and whether that read is strong enough to act on. Spreadsheets answer the first two slowly and usually skip the third.

## What it does

- **Operator profiler.** Who holds it, at what team loadout, where it makes contact, on which maps.
- **Op + utility sync.** Finds recurring teammate casts within `±6.5s` of each sniper round's anchor time, plus `0–15s` opening casts when the anchor is at or before `22s`. The anchor is the sniper's first kill, else first damage, else their first own ability cast or death, else 12s. Only kill, damage and death anchors are contact-timed. Every Op-sync read shows how many of its rounds are, and the Scout card says **mixed timing** when any are not (v1.3).
- **Timeout mode.** Nine round states (buy tier, momentum, clutch, saved Operator). A High Op alert fires only when the whole 95% interval clears the map-side baseline.
- **60-second timeout clock.** Real tactical timeouts last 60s, so the clock splits the talk into `00–15s` Op alert, `15–35s` utility counter and `35–55s` execute call, each read from recorded fields with `n` and a Wilson CI. It turns amber for the final 10s.
- **Shareable view link.** Team, map, side and timeout bucket live in the URL. One click copies the link for Discord; unknown values fall back to defaults.
- **Execute stress-test.** Pick a preset or draw a route, then play it against the round clock. Each historical hazard lights up with its integer penalty, over the Operator's recorded sightlines. The score prints as arithmetic a coach can check, `100 − 42 = 58`, or `max(5, 100 − 104) = 5 (floor 5)` on the floor, and crossing an aim wedge is noted apart from the distance penalty (v1.3).
- **Plan A vs Plan B (v1.1).** Pin a route and it stays on the map as a dashed ghost under the next one. The card shows the exposure delta (`+19 safer`), which Operator zones and utility the second route avoids or adds, the pace shift, and the sample, Wilson interval and walk-forward record behind the leading hazard. **Compare Default vs Alternate** does it in one click, and since v1.2 that click puts the safer route in Plan B: the lowest-exposure preset, or, when the open route is already safest, the open route against the most exposed preset. The demo's default view reads `+45 safer`.
- **Timeout check-off list (v1.2).** The coach ticks each of the three clock callouts once it is said, and it is stamped `called at 0:42 left`. Ticks are kept per team, map and side. **Copy brief** and the scouting pack then record what was actually called, with its evidence. The brief always fits one 2,000-character Discord message (v1.3).
- **Map Pool Op-Threat Board.** Op rate by map and side, with Newcombe 95% intervals for head-to-head differences.
- **2D round replay with event seek.** Every recorded cast, kill and plant is a marker on the round clock. One click jumps to 1.5s before it, and a strip on the map names the live event and the next one. Since v0.9, close events stack in separate lanes so no marker covers another. Since v1.0 every replay label carries its series tag (`S2 · R16 vs …`), so no two look alike.
- **Matchday scouting pack (v1.1).** One click downloads a Markdown opponent prep sheet per map for Notion, Discord or GitHub: both sides, walk-forward against map meta, early vs recent series, Operator and utility hazards, timeout counter-calls, the calls ticked off in the timeout and the pinned A/B comparison. Data values are escaped so they cannot ping a channel or break a table.
- **Coach Binder.** A printable A4 landscape dossier, one page per map: defense and attack minimaps with Operator aim wedges and lettered paired setups, up to three voice callouts with `n` and a Wilson CI, timeout Op probabilities, walk-forward repeatability and the early-vs-recent table for each side. A copyable Discord brief comes with it. In the demo, one click on **Dossier** gives three pages with wedges on both sides.
- **Adaptation delta (v1.0).** With four or more series on a map-side, early and recent halves are compared by date: the Op buy rate change in percentage points, and whether the #1 sniper perch held or shifted, with `n` and a Wilson CI for each half and a check against sampling noise. Under four series it says `needs 4+ series`. In the demo's default view the Op rate is steady (35% → 30%) while the #1 perch moved from A Door to A Stairs, on the strength of one series, and the app says that.
- **Walk-forward on the Scout panel and dossier.** It compares the team's next-series hit rate with chance, with the Wilson 95% interval, falls back to a labelled league score when the team can't be tested, and says why when neither exists. Since v0.9 the zero-login demo is scored too: the default view reads Op spot 1/2 (CI 9–91%, chance 50%) and Utility 2/2 (CI 34–100%, chance 58%), each series predicted only from earlier ones.

It combines the two suggested Category 1 blueprints: utility placement and Operator profiling.

On Haven defense, Cloud9 fields an Operator in 30 of 81 rounds (37%, 95% CI 27–48%) and in 62% of full buys, at a median team loadout of $4,680. OXY is the main holder. An Omen Dark Cover cast from C Site pairs with 7 of those 30 rounds, not all of them timed on observed contact. The observed round win rates were 47% with an Operator (95% Wilson CI 30%–64%) and 39% on non-Op full buys (95% Wilson CI 19%–64%). The intervals overlap substantially, illustrating why CounterCall shows confidence intervals alongside the estimates.

## How we built it

Python streams the official GRID feeds and `val-ability-supplements` into a local SQLite cache. FastAPI serves reports to a React and TypeScript console. The public preview is built from an invented league run through the same analytics, so no GRID data is redistributed.

252 automated tests: 52 in pytest (ingest, statistics, API, stress-test, sightlines, series timeline, strictly chronological walk-forward and its chance weighting, Op-sync anchor timing, license boundary) and 200 in Vitest (golden Python ↔ TypeScript parity, execute arithmetic and playback, tab switching in the running app, route A/B comparison and first-click pick, timeout check-off list, the Discord 2,000-character limit, scouting pack structure and escaping, unique replay labels, event seek and marker lanes, walk-forward, adaptation delta, dossier, timeout clock, permalink, license boundary).

![Architecture](https://raw.githubusercontent.com/Keyrook-Labs/countercall/main/docs_dev/architecture.svg)

## JetBrains tools

- A JetBrains project with run configurations for the API, the web app and the test suite.
- JetBrains Air alongside CLI coding agents, with separate streams for ingest, statistics and UI.

The full story, including six bugs our checks caught and traceable task → change → check examples, is in [JETBRAINS_AI_WORKFLOW.md](https://github.com/Keyrook-Labs/countercall/blob/main/docs_dev/JETBRAINS_AI_WORKFLOW.md).

## Measured results

817 valid series, 160 teams, 81,270 team-rounds, 1,012,110 ability casts, 19,352 sniper rounds.

Walk-forward means each series is predicted only from earlier ones. The chance baseline is averaged over the same held-out series as the hits.

| Top-2 next-series hit | Result (95% CI) | Chance baseline | League map meta |
|---|---|---|---|
| Operator spot | 52.8%, 666/1,262 (50.0–55.5%) | 40.1% | 59.9% |
| Opening utility | 87.5%, 3,645/4,165 (86.5–88.5%) | 39.8% | 86.7% |

Op-sync timing across 48,639 pairings of a teammate cast with a sniper round: 67.2% contact-timed, 27.9% on the sniper's own ability cast, 4.9% on a 12s fallback. 22.6% pair only through the opening window.

Team history beats chance on Operator spots but does worse than league map meta. Opening utility is only 0.8 points above map meta. We show this in the app, because a coach should know when a team-specific read is thin.

## Challenges

- GRID records the caster's position and view at cast time, not where utility lands. We draw origin and aim ray only.
- Feeds contain multiple sessions and rolled-back maps.
- A sniper's timing is not always observed. When no kill or damage is recorded, the anchor falls back to their own ability cast, and the app labels that instead of calling it contact.
- Small samples look convincing. Every insight shows `n` and a Wilson interval.
- The license forbids redistributing data, and judges still need a demo they can open. Hence two modes.

## Accomplishments

- One workflow from corpus to timeout call, covering VCT and Game Changers.
- A route score a coach can check by hand, identical in Python and TypeScript on a shared fixture.
- A published negative result against the map-meta baseline.

## What we learned

A baseline changes what a number means. 52.8% looks good against chance and poor against map meta. The baseline also has to be weighted like the number beside it: ours was averaged per cohort until a v1.3 review caught it.

## What's next

- Test whether blending map meta with team history beats either alone.
- Put the tool in front of coaches and measure which views they use during prep.

## Built with

Python, FastAPI, SQLite, React, TypeScript, Vite, pytest, Vitest, JetBrains IDE tooling, JetBrains Air, GRID esports data.

---

## How it maps to what judges consider

The [JetBrains announcement](https://blog.jetbrains.com/blog/2026/11/17/sky-s-the-limit-the-cloud9-jetbrains-global-hackathon-is-back/) lists these. Check the Devpost rules tab for weights before submitting.

| Consideration | Where to look |
|---|---|
| Use of JetBrains tools | `.idea/`, the workflow story |
| Design | Tactical map, round clock, A4 dossier |
| Problem solved | Timeout mode, execute stress-test, pre-match dossier |
| Originality | Op + utility sync, CI-gated alerts, walk-forward against map meta |
| Clear demonstration | Zero-login preview, video of 3:00 or less following `DEMO_SCRIPT.md` |

*Not affiliated with or endorsed by Cloud9, JetBrains, GRID or Riot Games.*
