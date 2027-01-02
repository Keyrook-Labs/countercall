# CounterCall v1.18.0 · The smoke that had to add up

**Cloud9 × JetBrains Sky’s The Limit 2026 · Category 1 VAL/GC · $1,000 Best AI-Powered Workflow Story**

On synthetic Haven defense, a coach pins **C Long** as Plan A and clicks **Counter Top Op Wedge**. A smoke clips the C Site Operator’s recorded wedge. The same route and hit pace now read **54 → 76 safety**. A 10-point wedge goes to zero and a 24-point perch zone drops to 12, accounting for all **22 points**. The demo had to produce the same explanation in a browser on GitHub Pages and in a local FastAPI session. JetBrains Air helped a solo builder work on those two runtimes and the coach workflow in parallel. The shared tests made the result reviewable. [December 29 bonus-prize announcement](https://cloud9.devpost.com/updates/47942-tell-your-ai-story) · [Judge walkthrough](JUDGE.md)

## Real Moments · Prompt That Worked, Bug Caught & Change Rejected (v1.18.0)

![Live PyCharm and JetBrains Junie 10-tool stdio MCP proof running countercall_verify_parity with 430/430 passing tests](docs_dev/mcp-proof-v118.png)

- **Prompt that worked:** Asking Junie & Air to run the exact same deterministic occlusion/mitigation arithmetic in both Python (`engine/analytics.py`) and TypeScript (`web/src/lib/sightline.ts`) backed by shared golden fixtures (`tests/golden_counter_utility.json`) — then wiring all **10 live Junie MCP tools** (including `countercall_defensive_playbook`, `countercall_compare_teams`, and `countercall_verify_parity`) directly onto that single verified engine.
- **Bug the agent-assisted verification caught:** A randomized sweep across 3,443 routes exposed a 1-ULP tie-break disagreement between Python's `math.hypot` and JS `Math.hypot` that shifted a hazard to another route segment; switching both engines to explicitly ordered `sqrt(dx*dx + dy*dy)` locked **0.000 discrepancy across all 21,803 routes**.
- **Change we rejected and why:** Rejected estimating observed ability landing spots from cast direction and rejected shipping scrubbed GRID exports on GitHub Pages — keeping **Cast Origin & Aim Ray** spatially honest and generating a 100% synthetic league for public Pages (`158` pytest + `272` Vitest = `430/430` PASS).

## Wave 32–36 · Can Junie explain the same call as the coach’s screen?

Try this prompt in Junie with [the project MCP configuration](.junie/mcp/mcp.json) set to synthetic mode.

> Scout Aurora Red GC on Haven defense. Prepare a 450-credit full-buy timeout. Replay the recommended route with and without the suggested utility, show the penalty arithmetic, then give me a Discord call. Separately, check what Aurora can read about Stratos Nova GC’s Lotus defense.

| Step | MCP tools | Evidence the coach can check |
| --- | --- | --- |
| Identify the teams and map | `countercall_overview`, `countercall_map_pool`, `countercall_scout_team` | Verify synthetic mode, select the played map and inspect the leading Operator card. |
| Prepare the call | `countercall_timeout_pack` | Read the full-buy gauge against the all-rounds baseline, then follow OP ALERT, UTILITY COUNTER and EXECUTE CALL. The headset brief fits in one Discord message. |
| Reproduce the spend | `countercall_stress_test`, `countercall_optimize_plan` | Pass the execute phase’s UV points and pace back to the solver. For A Long at 18s the 200 cr smoke earns 13.5 points. **29 raw − 13.5 credit = 15.5 net** gives **84.5 safety**, up from 71. |
| Check our own habits | `countercall_self_scout` | Set **our** side to defender. C Bend appears in 15/17 Op rounds (Wilson 95% CI 66–97%) and repeats in 3/3 later series. The Op-rate gap against Aurora’s attack is +18.8 pp (Newcombe 95% CI +1.1 to +35.0). |

**Why do the two Haven calls differ?** The Scout button follows the C Site threat onto C Long at 22s. A fresh Timeout compares preset routes at 18s and selects A Long before buying utility. Replaying the exact waypoints, pace and placements makes each score independently checkable. The [Python tests](tests/test_mcp_server.py) replay the MCP answer through the stress tool. The [React tests](web/src/App.replay.test.tsx) follow the C Site card through to the pinned call.

The upgrade also caught a stale verification path. The old HTTP file looked for a bare array of teams and nine buckets from `/api/timeout`. The API wraps teams in `teams` and returns one selected bucket plus its baseline. The full nine-state table lives on `/api/report`. The refreshed requests exercise every application endpoint.

**Verified in Wave 36** · **430 tests passed** (158 pytest including 60 MCP tests, 272 Vitest in 24 files). Both `.venv/bin/python -m engine.mcp_server` and `.venv/bin/python engine/mcp_server.py` list and execute all ten tools. Tests check errors, zero spend, absent samples, and a strict limit below 2,000 characters across all 54 synthetic reports. TypeScript and the synthetic Pages build passed.

## JetBrains Tool Matrix & Verification Pipeline

| JetBrains Tool | Committed Evidence in Repo | Role in CounterCall |
| --- | --- | --- |
| **PyCharm / WebStorm / IntelliJ IDEA** | [`.idea/runConfigurations/`](.idea/runConfigurations/) (7 shared configs) + [`.idea/inspectionProfiles/Project_Default.xml`](.idea/inspectionProfiles/Project_Default.xml) | Unified Python (`.venv` FastAPI + SQLite + MCP) and TypeScript (`web/` Vite + Vitest) workspace with strict type and unused-import inspections. |
| **JetBrains HTTP Client** | [Nine executable requests](requests/countercall-api.http) | Discover teams and maps, then verify the report, map pool, matchup, timeout, stress test and benchmark against the local API. |
| **Junie and MCP** | [Guidelines](.junie/guidelines.md) · [Server](engine/mcp_server.py) · [Timeout script](engine/timeout.py) | Expose ten tools using the same local reports, Self-Scout audit, defensive playbook compiler, team comparator, parity verifier and solver as the workbench. |
| **JetBrains Air** | [Engineering log](docs_dev/JETBRAINS_AI_WORKFLOW.md) | Coordinate work on ingest, statistics and the coach UI, then check the shared fixtures in both runtimes. |

```mermaid
flowchart LR
  J["Junie · 10 MCP tools"] --> PY["Python engine · 158 pytest"]
  PY <--> G["Shared scoring and Self-Scout fixtures"]
  TS["React workbench · 272 Vitest"] <--> G
  PY --> H["HTTP Client · 9 endpoints"]
  TS --> P["Synthetic GitHub Pages build"]
```

## Three prompts that made the work testable

The first two prompts below are reconstructed from the recorded engineering tasks. The third quotes the Wave 14 brief. Each one ended with a repository check we could run in the IDE.

| Prompt | What we ran and reviewed |
| --- | --- |
| “Calibrate the team-history and map-meta blend with Bühlmann–Straub empirical Bayes. Fit the prior strength from strictly earlier series. Score every same-start series as a batch before either pool learns from it. Compare chance, team, league and blend on the same held-out series.” | Junie’s guidelines made sample size and Wilson 95% intervals part of the contract. The review checked series-by-series predictions, including a deliberately leaky implementation that failed the timestamp-isolation tests. [Estimator](engine/stats.py) · [Pytest regressions](tests/test_engine.py) |
| “Join ability supplements on the exact cast event ID. Carry the observed caster position and view into the report. Draw Cast Origin & Aim Ray and make the UI distinguish a recorded cast from a proposed counter.” | The ingest stream produced the event contract. The UI stream consumed normalized origin and direction from the report. We reviewed the replay and map against the same evidence. [Ingest](engine/ingest.py) · [Scout and map](web/src/components/TacticalMap.tsx) |
| “Implement the EXACT same deterministic occlusion/mitigation math in BOTH Python (engine/analytics.py) and TypeScript (web/src/lib/sightline.ts) with shared golden parity tests verifying 0.000 discrepancy across all fields!” | We checked complete results, including placement windows, crossing times, credited hazard rows, checklist order and printed arithmetic. The same fixtures cover a smoke tangent, a one-millisecond flash miss, a 7-point wedge halved to 3.5, and a smoke plus flash aimed at the same perch. [Shared counter fixture](tests/golden_counter_utility.json) · [Vitest parity checks](web/src/api.test.ts) |

![Synthetic Lotus Scout showing held-out calibration, timing evidence, the A Root Operator perch and the Counter in Execute Lab action](docs_dev/screenshot-scout.png)

## Bugs the checks exposed

- **One bit moved the hazard to another segment.** The v1.4 goldens passed. An AI-assisted randomized sweep found a disagreement in the first 3,443 routes. Python’s `math.hypot` and JavaScript’s `Math.hypot` produced different last bits on an almost tied distance. A different segment won the tie, so the same route could show the hazard at a different point in playback. Both scorers switched to an explicitly ordered square root of the sum of squares. The follow-up sweep matched every field across **21,803 routes**. [Recorded v1.4 verification](docs_dev/JETBRAINS_AI_WORKFLOW.md#v14--blended-prediction-and-scored-aim-wedges)
- **A late cast let a series train on itself in v0.9.** The agent-assisted review found a mismatch between the condition for listing a series and the condition for collecting its opening labels. A late first cast could list a series twice, so its next pass could learn from its own result. We fixed the distinct-series bookkeeping and pinned a regression with a late first cast. [Regression test](tests/test_engine.py) · [Recorded fix](docs_dev/JETBRAINS_AI_WORKFLOW.md#traceable-examples-task--proposed-change--verification-catch)
- **Re-ranking after smoke would charge a ninth hazard.** In the v1.7 crowded-route case, the raw eight total **91**. A smoke earns **17.5** points, so the total must be **73.5**. Sorting on net penalty would pull another 10-point wedge into the eight and yield **83.5**. The fixture pins hazard membership and arithmetic in both runtimes. A separate case catches double credit when smoke and flash cover the same crossing. The smoke takes precedence, and the flash can still earn credit when the crossing falls outside the smoke window. [Shared counter fixture](tests/golden_counter_utility.json)
- **Visual screenshot QA caught unrounded float cue timestamps in v1.8.0.** When we wired **Send to 60s Timeout** (`buildTimeoutExecuteBrief`) so coaches could pin an Execute Lab counter-utility plan straight beneath the live 60-second clock, all 339 unit tests passed—but inspecting the `1280×800` Chrome screenshot immediately exposed `T+14.864s Smoke LoS Block C Site` on the headset card. Rounding display cues to `0.1s` (`T+14.9s`) while keeping underlying occlusion arithmetic untouched made the card readable at a glance during a timeout. [Handoff builder](web/src/lib/counterWhiteboard.ts) · [Handoff tests](web/src/lib/timeoutExecuteHandoff.test.ts)

## Decisions we kept in human review

| Proposed shortcut | Decision |
| --- | --- |
| Estimate observed utility landing spots from cast direction | Reject it. GRID records the caster’s position, view direction and velocity at cast time. Those fields support **Cast Origin & Aim Ray**. The smoke and flash marks in Execute Lab are coach placements on a proposed plan. |
| Put a scrubbed GRID export or a hand-authored imitation of its rows on GitHub Pages | Reject it. Removing display names leaves match IDs and raw statistics in the data. We generate a fictional league and run it through the normal report builder. Pytest regenerates the bundle byte for byte and checks published identities and asset inventory. |
| Promote a high percentage from a small sample | Reject it. Coaches need the denominator, a Wilson 95% interval, and held-out repeatability where applicable. A Self-Scout flag requires at least four opportunities, appearances in at least two series, and observed and blended rates of at least one in three. |

[Data contract and limits](docs_dev/METHODOLOGY.md) · [Release guards](tests/test_self_scout.py)

![Earlier Execute Lab on synthetic Haven showing the pinned route and the original A/B safety arithmetic](docs_dev/screenshot-execute.png)

## The JetBrains setup

We opened the repository as one JetBrains project with `.venv` as the Python interpreter and the web package under `web/`. **CounterCall API (Real GRID / Synthetic)** runs `uvicorn engine.api:app --host 127.0.0.1 --port 8090 --reload` from the root. Its `STL_DATA_DIR` points to a sibling folder. **CounterCall Web (Vite)** runs `npm run dev` on port 5173 and proxies `/api` to port 8090. **Pytest Suite** runs `pytest -v` from the root. **Vitest Suite** runs `npm test` in `web/`. The project module excludes the virtualenv, local cache, npm modules and build output from indexing. [Shared run configurations](.idea/runConfigurations/) · [Project module](.idea/countercall.iml)

JetBrains Air and CLI coding agents followed three parallel streams. The ingest stream owned event joins and SQLite records. The statistics stream owned the chronological evidence and JSON reports. The coach UI stream owned the map, replay, and synthetic Pages build. We reviewed changes at those interfaces in the IDE. Root `AGENTS.md` set the data, spatial, and evidence rules. `.junie/guidelines.md` carried the same constraints and the parity and release commands into agent sessions. [Agent instructions](AGENTS.md) · [Junie guidelines](.junie/guidelines.md) · [JetBrains Air engineering log](docs_dev/JETBRAINS_AI_WORKFLOW.md)

Run **Pytest Suite** and **Vitest Suite**, then open Haven defense for Aurora Red GC. Pin **C Long**, apply the suggested smoke, and inspect the score. Arm **Anti-Op Flash Window** and click the C Site perch. Remove the smoke to see the flash credit, then raise the hit pace to see the crossing miss the placed flash window. In the Wave 14 release check, a separate sweep across all 54 synthetic report views matched every result field on **21,803 routes**, including **14,269** with placed counters. [Reproduction steps](JUDGE.md)

## Wave 16 (v1.9.0)

- The release check compared complete Python and TypeScript results for **21,803 synthetic routes** across 54 reports, including 14,269 with counter placements. The maximum safety discrepancy was **0.000**. The handoff tests separately check credit spend, rounded cast cues and safety gained above the score floor. [Scorer parity fixtures](tests/golden_counter_utility.json) · [Handoff tests](web/src/lib/timeoutExecuteHandoff.test.ts)
- The Discord budget tests keep messages **under 2,000 characters** with the Anti-Op call intact across every synthetic report, including filled timeout logs. The binder integration test pins synthetic Haven’s C Long smoke in Execute Lab, checks the Timeout economy pill and reloads the binder to verify that the call appears on exactly one A4 page. [Export budget tests](web/src/brief.test.ts) · [Binder tests](web/src/dossier.test.ts)

## Wave 17–18 (v1.10.0–v1.11.0) · Budget Optimizer & Coach-Readable Visual Meter Overhaul

- Added a deterministic budget-bounded **1- and 2-piece Counter-Utility Optimizer (`optimizeCounterPlan`)** with interactive **3-tier economy pills (`Eco ≤250` · `Std ≤450` · `Full ≤500`)** over the exact golden-pinned execute scorer, pruning redundant second placements and auto-pinning baseline Plan A.
- **Visual audit & real bugs caught in Wave 18:**
  1. At `1280×800`, our 5-step `.journey` tab bar clipped `60s Timeout` and `Execute Lab` behind `Dossier`; switching `.journey` to a `560px` container breakpoint with centered compact labels eliminated every pixel of clipping (`tabsOverflow: false`).
  2. Replaced prose-only Plan A/B numbers with side-by-side **Safety Meter Bars** (`0–100` color-coded bars + Op/Utility/Credit breakdown strips) and rounded whiteboard start/end timestamps to `0.1s` (`14.1–26.1s`).
  3. Vitest (`App.replay.test.tsx:138`) immediately caught a real DOM ordering bug when the budget pills reused `.num` before the `2/2` slot counter — fixed by placing the slot counter first and keeping `252/252` Vitest + `98/98` pytest green. [Optimizer & economy tests](web/src/lib/timeoutExecuteHandoff.test.ts)

## Wave 19 (v1.12.0) · Scout-to-Execute handoff

- **Counter in Execute Lab** opens the matching route from an Operator card and compares the same route and pace with up to 450 credits of counter-utility. On synthetic Lotus, the A Root card opens **Through Op #1 at T+18s**. The optimizer earns **12.5 penalty points of credit** and **+10.5 safety** after the score floor. The coach can send the plan to Timeout and print it in the three-page A4 Dossier. [Handoff tests](web/src/App.replay.test.tsx)
- Timeout puts each round-state rate on a 0–100% bar with a map-side baseline tick. On synthetic Lotus attack, **Late / clutch** earns **LIFT** at **50%** (8/16 rounds, Wilson 95% CI 28–72%) against a **17%** baseline. Self-Scout uses the same scale for both squads alongside their counts and intervals. [Risk bars](docs_dev/screenshot-timeout-handoff-v18.png) · [Matchup bars](docs_dev/screenshot-selfscout.png)

![Execute Lab on synthetic Lotus attack immediately after the Scout handoff, with the same route in both plans and +10.5 safety under a 450-credit budget](docs_dev/screenshot-execute-graphic-v111.png)

## Waves 20–23 · Visual QA and optimizer parity

- The map strip measured a tile relative to the top bar and scrolled Lotus off the left edge. Measuring the tile and strip bounding rectangles together fixed the centering.
- The Utility filter once showed **Top 10 15** for fifteen available spots. The pill now shows **Top 10**, the number visible on the map.
- A schema check caught `countercall_scout_team` returning the nested map object where Junie expected a map key.
- The first MCP optimizer used a route-centroid heuristic and missed an affordable smoke. On synthetic Haven, the [regression test](tests/test_mcp_server.py) now requires **48 → 55.5** for the same route. The [shared optimizer fixture](tests/golden_optimizer.json) has nine cases covering placement choices, budget limits and routes where no spend improves safety.

![Priority-tiered Utility filter pill strip on Haven Attack at 1280×800](docs_dev/screenshot-utility-pills-v115.png)
