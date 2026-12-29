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
- **Blended next-series prediction (v1.4).** Team history is specific but thin, league map meta is large but generic. CounterCall shrinks each team's picks toward its map-side meta, weighted by how much teams really differ from each other (the Bühlmann–Straub credibility model, re-estimated from earlier series only). On the corpus it matches map meta on Operator spots and beats both sources on opening utility.
- **Op + utility sync.** Finds recurring teammate casts within `±6.5s` of each sniper round's anchor time, plus `0–15s` opening casts when the anchor is at or before `22s`. The anchor is the sniper's first kill, else first damage, else their first own ability cast or death, else 12s. Only kill, damage and death anchors are contact-timed. Every Op-sync read shows how many of its rounds are, and the Scout card says **mixed timing** when any are not (v1.3).
- **Timeout mode.** Nine round states (buy tier, momentum, clutch, saved Operator). A High Op alert fires only when the whole 95% interval clears the map-side baseline.
- **60-second timeout clock.** Real tactical timeouts last 60s, so the clock splits the talk into `00–15s` Op alert, `15–35s` utility counter and `35–55s` execute call, each read from recorded fields with `n` and a Wilson CI. It turns amber for the final 10s.
- **Shareable view link.** Team, map, side and timeout bucket live in the URL. One click copies the link for Discord; unknown values fall back to defaults.
- **Execute stress-test.** Pick a preset or draw a route, then play it against the round clock. Each historical hazard lights up with its integer penalty, over the Operator's recorded sightlines. Walking into a perch's recorded aim wedge is its own itemized penalty on top of passing close to it (v1.4), and the score prints as arithmetic a coach can check, `100 − 47 = 53`, or `max(5, 100 − 104) = 5 (floor 5)` on the floor. Python and TypeScript return identical results, field for field.
- **Plan A vs Plan B (v1.1).** Pin a route and it stays on the map as a dashed ghost under the next one. The card shows the exposure delta (`+25 safer`), which Operator zones, aim wedges and utility the second route avoids or adds, the pace shift, and the sample, Wilson interval and walk-forward record behind the leading hazard. **Compare Default vs Alternate** does it in one click, and since v1.2 that click puts the safer route in Plan B: the lowest-exposure preset, or, when the open route is already safest, the open route against the most exposed preset. The demo's default view reads `+39 safer`.
- **Timeout check-off list (v1.2).** The coach ticks each of the three clock callouts once it is said, and it is stamped `called at 0:42 left`. Ticks are kept per team, map and side. **Copy brief** and the scouting pack then record what was actually called, with its evidence. The brief always fits one 2,000-character Discord message (v1.3).
- **Map Pool Op-Threat Board.** Op rate by map and side, with Newcombe 95% intervals for head-to-head differences.
- **2D round replay with event seek.** Every recorded cast, kill and plant is a marker on the round clock. One click jumps to 1.5s before it, and a strip on the map names the live event and the next one. Since v0.9, close events stack in separate lanes so no marker covers another. Since v1.0 every replay label carries its series tag (`S2 · R16 vs …`), so no two look alike.
- **Matchday scouting pack (v1.1).** One click downloads a Markdown opponent prep sheet per map for Notion, Discord or GitHub: both sides, walk-forward against map meta, early vs recent series, Operator and utility hazards, timeout counter-calls, the calls ticked off in the timeout and the pinned A/B comparison. Data values are escaped so they cannot ping a channel or break a table.
- **Coach Binder.** A printable A4 landscape dossier, one page per map: defense and attack minimaps with Operator aim wedges and lettered paired setups, up to three voice callouts with `n` and a Wilson CI, timeout Op probabilities, walk-forward repeatability and the early-vs-recent table for each side. A copyable Discord brief comes with it. In the demo, one click on **Dossier** gives three pages with wedges on both sides.
- **Adaptation delta (v1.0).** With four or more series on a map-side, early and recent halves are compared by date: the Op buy rate change in percentage points, and whether the #1 sniper perch held or shifted, with `n` and a Wilson CI for each half and a check against sampling noise. Under four series it says `needs 4+ series`. In the demo's default view the Op rate is steady (35% → 30%) while the #1 perch moved from A Door to A Stairs, on the strength of one series, and the app says that.
- **Walk-forward on the Scout panel and dossier.** It scores chance, team history, league map meta and the blend on the same held-out series, with the blend's Wilson 95% interval, falls back to a labelled league score when the team can't be tested, and says why when neither exists. The demo's default view reads Op spot: team 1/2, meta 0/2, blend 1/2 (chance 50%), and Utility 2/2 for all three (chance 58%), each series predicted only from earlier ones.

It combines the two suggested Category 1 blueprints: utility placement and Operator profiling.

On Haven defense, Cloud9 fields an Operator in 30 of 81 rounds (37%, 95% CI 27–48%) and in 62% of full buys, at a median team loadout of $4,680. OXY is the main holder. An Omen Dark Cover cast from C Site pairs with 7 of those 30 rounds, not all of them timed on observed contact. The observed round win rates were 47% with an Operator (95% Wilson CI 30%–64%) and 39% on non-Op full buys (95% Wilson CI 19%–64%). The intervals overlap substantially, illustrating why CounterCall shows confidence intervals alongside the estimates.

## How we built it

Python streams the official GRID feeds and `val-ability-supplements` into a local SQLite cache. FastAPI serves reports to a React and TypeScript console. The public preview is built from an invented league run through the same analytics, so no GRID data is redistributed.

265 automated tests: 61 in pytest (ingest, statistics, API, stress-test, aim-wedge geometry, series timeline, strictly chronological walk-forward with leakage and matched-denominator checks for the blend, Op-sync anchor timing, license boundary) and 204 in Vitest (golden Python ↔ TypeScript parity, execute arithmetic and playback, tab switching in the running app, route A/B comparison and first-click pick, timeout check-off list, the Discord 2,000-character limit, scouting pack structure and escaping, unique replay labels, event seek and marker lanes, walk-forward, adaptation delta, dossier, timeout clock, permalink, license boundary).

![Architecture](https://raw.githubusercontent.com/Keyrook-Labs/countercall/main/docs_dev/architecture.svg)

## JetBrains tools

- A JetBrains project with run configurations for the API, the web app and the test suite.
- JetBrains Air alongside CLI coding agents, with separate streams for ingest, statistics and UI.

The full story, including six bugs our checks caught and traceable task → change → check examples, is in [JETBRAINS_AI_WORKFLOW.md](https://github.com/Keyrook-Labs/countercall/blob/main/docs_dev/JETBRAINS_AI_WORKFLOW.md).

## Measured results

817 valid series, 160 teams, 81,270 team-rounds, 1,012,110 ability casts, 19,352 sniper rounds.

Walk-forward means each series is predicted only from earlier ones. All four columns score the same held-out series.

| Top-2 next-series hit | Series-weighted chance | Team history only | League map meta only | CounterCall blend (95% CI) |
|---|---|---|---|---|
| Operator spot (1,262 series) | 40.1% | 52.8% | 59.9% | **60.0%** (57.3–62.7%) |
| Opening utility (4,165 series) | 39.8% | 87.5% | 86.7% | **89.7%** (88.8–90.6%) |

Op-sync timing across 48,639 pairings of a teammate cast with a sniper round: 67.2% contact-timed, 27.9% on the sniper's own ability cast, 4.9% on a 12s fallback. 22.6% pair only through the opening window.

Team history alone trails map meta on Operator spots. The blend learns that and leans on the meta there (median team weight 8%), closing the gap. On opening utility teams differ more (61% team weight), and the blend beats both sources: it hits 315 series that map meta misses against 190 the other way, and 143 against 51 for team history. The prior strength is never tuned on the test series.

## Challenges

- GRID records the caster's position and view at cast time, not where utility lands. We draw origin and aim ray only.
- Feeds contain multiple sessions and rolled-back maps.
- A sniper's timing is not always observed. When no kill or damage is recorded, the anchor falls back to their own ability cast, and the app labels that instead of calling it contact.
- Small samples look convincing. Every insight shows `n` and a Wilson interval.
- The license forbids redistributing data, and judges still need a demo they can open. Hence two modes.

## Accomplishments

- One workflow from corpus to timeout call, covering VCT and Game Changers.
- A route score a coach can check by hand, identical in Python and TypeScript on a shared fixture.
- A map-meta baseline that exposed a weakness in team-only history, and a leak-free Empirical-Bayes blend that fixes it.

## What we learned

A baseline changes what a number means. 52.8% looks good against chance and poor against map meta, which is why the app now blends the two. The baseline also has to be weighted like the number beside it: ours was averaged per cohort until a v1.3 review caught it.

## What's next

- Walk-forward test the route exposure score against round outcomes.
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
| Originality | Op + utility sync, CI-gated alerts, Empirical-Bayes blend of team history and map meta, scored aim wedges |
| Clear demonstration | Zero-login preview, video of 3:00 or less following `DEMO_SCRIPT.md` |

*Not affiliated with or endorsed by Cloud9, JetBrains, GRID or Riot Games.*
