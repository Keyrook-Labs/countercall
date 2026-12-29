# Building CounterCall with JetBrains Air and IDE tooling

*Entry for the **Best AI-Powered Workflow Story** bonus prize, Cloud9 × JetBrains: Sky's The Limit 2026.*

CounterCall is a VALORANT and Game Changers scouting workbench for Cloud9 coaches. A solo builder used coding agents to write it. What made that workable was giving every agent change something that could fail: a test, an integrity check, a shared fixture or a real browser session. This page records the decisions and the bugs those checks found.

![CounterCall Architecture](architecture.svg)

## Project setup

The repository holds two runtimes, Python (FastAPI and ingest) and TypeScript (React and Vite), in one JetBrains project.

| File | What it does |
|---|---|
| `.idea/runConfigurations/CounterCall_API.xml` | Runs `uvicorn engine.api:app` on `127.0.0.1:8090` with `--reload` and `STL_DATA_DIR` pointing outside the repo |
| `.idea/runConfigurations/CounterCall_Web.xml` | Runs the Vite dev server, which proxies `/api` to port 8090 |
| `.idea/runConfigurations/Pytest_Suite.xml` | Runs the backend suite from the project root |
| `.idea/runConfigurations/Vitest_Suite.xml` | Runs `npm test` in `web/`, the frontend suite |
| `.idea/runConfigurations/FastAPI_Backend.xml`, `Web_Dev.xml` | Short aliases of the API and web configurations |
| `.idea/countercall.iml` | Marks `engine/` and `web/src/` as sources and `tests/` as tests; excludes `.venv/`, `.cache/`, `web/node_modules/` and `web/dist/` |

Excluding `.cache/` keeps the IDE from indexing a SQLite file of about 450 MB. `.gitignore` is what keeps GRID data out of git.

`AGENTS.md` at the repository root gives every agent the same hard rules: no GRID data in git, cast origins and aim rays only, sample size and Wilson interval on every insight, a synthetic-only public build.

## JetBrains Air workflow

We used JetBrains Air alongside CLI coding agents and split the work into three parallel streams with narrow contracts between them:

1. **Data contract and ingest.** Streaming `.zst` parser, session resets, rolled-back maps, and the event-ID join to `val-ability-supplements`. The SQLite output records teammate casts eligible for Op sync within `±6.5s` of each sniper round's anchor time, plus `0–15s` opening casts when the anchor is at or before `22s`.
2. **Statistics.** Wilson and Newcombe intervals, deterministic spatial clustering, aim coherence and chronological walk-forward. Input: the schema. Output: a JSON report.
3. **Coach UI and license boundary.** Tactical map, round replay, timeout and execute tools, and a synthetic bundle for the public preview. Input: the JSON report, typed in `web/src/types.ts`.

## Architecture decisions

| Decision | Alternative | Why |
|---|---|---|
| Build a local SQLite cache once | Parse feeds per request | A Cloud9 Haven report takes about 14 ms from the cache; a full ingest takes minutes |
| One report builder for real and synthetic data | Hand-written demo JSON | The public preview runs the same Python analytics as coach mode, on an invented league |
| Heuristic exposure score with visible arithmetic | A learned win-probability model | A coach can check `100 − 47 = 53` against the listed penalties, and each penalty names its evidence |
| Empirical-Bayes blend with `K` estimated from earlier series | A hand-set blend weight | Bühlmann–Straub is the standard credibility estimator, and estimating it before each series leaves nothing to tune on the test data |
| Stress-test in both Python and TypeScript | Require a server | The static preview must score routes in the browser; a shared golden fixture pins parity |
| Draw cast origin and aim ray | Estimate landing spots | GRID does not record landing coordinates |

## Traceable examples: task → proposed change → verification catch

Each engineering loop below is directly traceable in git history and pinned by an automated regression test:

| Task | Proposed change | What verification caught | Guard now in the repository |
|---|---|---|---|
| Score opening utility walk-forward, one series at a time | `engine/analytics.py` listed a series on any cast but collected labels only from casts by `20s` | A series whose first cast came late was listed more than once and scored against itself (fixed in `acd8f99`) | `test_utility_walk_forward_lists_each_series_once` |
| Ingest feeds that hold several sessions and replayed maps | `engine/ingest.py` appended rows as each round closed | Replayed rounds left duplicate and stale rows (fixed in `4264b94`) | `test_extract_series_deduplicates_replayed_rounds` |
| v1.3: weight the chance baseline like the hits | `walk_forward_folds` in `engine/stats.py` returns hit and chance per held-out series; the benchmark pools them | On the test fixture the old cohort average reads 58.3% chance and a −8.3 pp lift where series weighting gives 37.5% and +12.5 pp. On the corpus, chance moved 39.2% → 40.1% (Operator) and 43.5% → 39.8% (utility) | `test_benchmark_chance_is_weighted_by_the_same_held_out_series_as_the_hits` |
| v1.3: print score arithmetic a coach can check | `safetyFormula` in `web/src/api.ts`, `safety_formula` in Python | Floored routes printed `100 − 24 − … = 5`, which is false, and a Vitest test asserted that string | A `floorCase` in `tests/golden_stress_test.json`; a Vitest sweep recomputes the formula of every preset on all 54 demo map-sides |
| v1.3: show the live map on the 60s Timeout tab | One condition in `changeMode` and a pace reset in `web/src/App.tsx` | A running replay kept the Op perches, wedges and tells hidden, and the last map's hit pace set the next execute call | `web/src/App.replay.test.tsx` mounts the real app; reverting those two lines fails both tests |
| v1.3: keep **Copy brief** to one Discord message | Smaller layouts tried in order in `web/src/brief.ts` | Measured before the change, demo briefs reached 2,926 characters with three ticked calls, over Discord's 2,000 | `web/src/brief.test.ts` checks about 2,200 demo briefs |
| v1.3: stop calling every Op-sync pair contact-timed | `anchor_source` in `engine/ingest.py`, carried to the cards, map, pack and brief | Cards said `Paired within ±6.5s` and `first contact`. The anchor is the sniper's own cast for 27.9% of cast–sniper pairings, and 22.6% pair only through the opening window | `test_extract_series_records_how_each_sniper_anchor_was_timed`, `test_op_sync_reports_never_present_cast_or_fallback_anchors_as_contact` |

The v1.3 audit-hardening loops ran under the `Pytest Suite` and `Vitest Suite` run configurations (52 + 200 = **252 tests**), plus a headless Chrome pass at 1280×800 over the built demo with 0 console or HTTP errors.

### v1.4 — Blended prediction and scored aim wedges

The gate is the two suites the shared run configurations wrap, `Pytest Suite` (`pytest -v`, 61 tests) and `Vitest Suite` (`npm test`, 204 tests), then `npm run typecheck`, `npm run build:pages` and a headless Chrome pass at 1280×800 with 0 console or HTTP errors. In a JetBrains IDE the first two are one click each.

| Task | Proposed change | What verification caught | Guard now in the repository |
|---|---|---|---|
| Score aim-wedge crossings identically in Python and TypeScript | `_wedge_entry` and `wedgeEntry` clip each route segment against the drawn sector | The golden fixtures passed, yet a randomized cross-check of 3,443 demo routes found one where `math.hypot` and `Math.hypot` differed in the last bit and tagged a hazard to a different segment. Both engines now use `sqrt`, and 21,803 routes agree on every field | The golden fixtures assert whole results, strings included, in pytest and Vitest |
| Blend team history with map meta without leakage | `walk_forward_blend` replays series by scheduled start | Deliberate leaks confirm the tests bite: learning a batch before predicting it failed 5 tests, and letting the league see later series failed 3 | `test_blend_never_sees_the_future_or_a_series_starting_at_the_same_time`, `test_blend_holds_out_series_that_start_together` |
| Put four walk-forward columns in the Coach Binder | A four-row table in the dossier's third column | All unit tests passed while 23 of the 27 demo dossier pages ran past the footer line. Measuring in headless Chrome found it | A compact table; all 27 pages fit |

## Six engineering bugs the verification loops caught

**1. SQLite corruption on an ExFAT USB drive.** The first full ingest wrote the cache to an unjournaled ExFAT volume with `PRAGMA journal_mode=OFF`. Ingest reported success and a later query failed with `database disk image is malformed`. The cache moved to local APFS with WAL during the build. `build_cache()` now writes a temporary file, runs `PRAGMA quick_check` and replaces the old cache only if the result is `ok`.

**2. Wilson upper bound of `0.9999999999999999`.** A `pytest` edge case for `k == n` failed on floating-point error. `engine/stats.py` now returns exactly `1.0` at `k == n` and `0.0` at `k == 0`.

**3. Slow ingest.** Profiling showed 121s per 100 series, mostly `json.loads()` on events the analytics never read. A substring pre-filter before parsing plus `ProcessPoolExecutor` brought the full 817-series build to **262.6s** (recorded in the cache's `metadata` table), a **~3.8× speedup** over the **~16.5 min** extrapolated from the previous ingest rate.

**4. Python and TypeScript rounding drift.** An out-of-window Operator hazard is worth 70% of its base penalty. For a base of 15 that is 10.5: Python's `round()` gives 10 and JavaScript's `Math.round()` gives 11. Both engines now use integer floor (`(base * 7) // 10` and `Math.floor((base * 7) / 10)`), and `tests/golden_stress_test.json` is asserted by both `pytest` and `vitest`.

**5. The Clear button that re-seeded forever.** Browser QA found that pressing `Clear` in the execute tool emptied the waypoints, which triggered a `useEffect` watching `waypoints.length === 0`, which restored the default preset. The same loop blocked replay selection from that tab. A ref now records which team, map and side has already been seeded.

**6. Real tokens in the public bundle.** The GitHub Pages build must not contain GRID data. `engine/export_demo.py` refuses to write a bundle containing a forbidden real token, and `pytest` and `vitest` check the bundle and frontend sources again. The guard is a short list of known tokens, so it backs up the main control: the exporter only reads `engine/synthetic.py`.

## Verification & release highlights (v1.0 – v1.2)

Every release iteration ran under the same project guardrails in `.idea/runConfigurations/` (`Pytest Suite`, `Vitest Suite`, `CounterCall API`, `CounterCall Web`), `AGENTS.md`, and `.junie/guidelines.md`.

### v1.0 — Chronological Adaptation Delta & Unique Replay Labels

| Bug caught by verification | How it was fixed & verified |
|---|---|
| **Replay labels repeated.** 27 of the 54 demo map-sides listed identical entries, the same round against the same opponent from two series. Labels now start with a series tag | A Vitest test renders the real dropdown for all 54 map-sides; pytest checks that no series and round repeat, in the bundle and in a freshly built league |
| **Adaptation delta.** Python adds per-series totals to the report; `web/src/lib/adaptation.ts` splits them by date and counts | Vitest covers the split, the steady threshold, ties and the under-4-series case; pytest reconciles the totals against SQL on every demo map-side |
| **A shift resting on one series.** On the default view the #1 perch reads *shifted* only because of the third series | Detected during output inspection; the view now explicitly annotates `A Stairs comes from S3 alone` |
| **Dossier pages already too full.** Two pages ran 5px past the footer and two tables spilled 1px sideways in v0.9, with all tests passing | Measuring all 27 demo dossier pages in headless Chrome found both; spacing was tightened, and the new table went under each side column |
| **Old bundles piling up.** `build:pages` writes outside the Vite root, so it does not empty `docs/assets` | Caught in `git status`; stale hashed bundles are removed on release |

### v1.1 — Execute Lab Plan A vs Plan B & Scouting Pack Export

| Bug caught by verification | How it was fixed & verified |
|---|---|
| **A capped hazard is not an avoided one.** The stress-test scores only the top 8 hazards, and 53 of 203 demo preset routes meet more. Diffing only scored lists falsely marked a pushed-down hazard as avoided | Hazard collection was split out of `evaluateExecutePlanClient` (keeping the golden Python parity fixture green), and a 9-hazard test asserts *past top 8* accuracy |
| **Scouting pack escaping.** Team, player and callout names go into Markdown pasted into Discord or GitHub | Unit tests feed mentions, links, HTML, pipes and newlines through every field and verify rectangular tables |
| **Full UI regression check** | Headless Chrome at 1280×800 against built `docs/`: pin, swap, clear, team/map/side resets and both exports — 0 console or HTTP errors |

### v1.2 — Smart First-Click Safer Compare & 60s Timeout Checklist

| Bug caught by verification | How it was fixed & verified |
|---|---|
| **First compare click previously read riskier.** v1.1 picked the next preset blindly, which read riskier on 34 of 54 demo map-sides | A Vitest test runs first-click compare from every preset and a hand-drawn route across all 54 map-sides: it now reads `+XX safer` whenever a safer route exists (`+45 safer` on default) |
| **Check-off integrity.** A tick is keyed to the exact phase and callout headline, so changing round state or pace never misattributes an unsaid call | Vitest covers ticking, team/map/side scoping, clock stamps, and hostile-string escaping across `Export Pack (.md)` and `Copy Brief` |
| **End-to-end verification gate** | `.venv/bin/pytest -q` (47 tests) + `cd web && npm run typecheck && npm test && npm run build && npm run build:pages` (188 Vitest tests; **235 total**) + headless Chrome 1280×800 (`0` errors) |

## What we learned

- Encode every hard invariant in `.junie/guidelines.md` and `AGENTS.md`, then enforce it with an automated test.
- Give parallel workstreams a typed contract (SQLite schema, JSON report, golden Python↔TypeScript fixture) so each layer stays independently verifiable.
- Unit tests alone did not find the execute re-seed loop or 5px dossier overflow; pairing IDE run configurations with real 1280×800 browser measurements caught both.
- Keep measured benchmark figures next to the exact command that reproduces them: `python -m engine.benchmark`.
- Test what the screen prints, not only the number behind it. The floored score was right and its printed arithmetic was not.
- Compare two runtimes on thousands of generated inputs, not only on fixtures.
- Break the guard on purpose once. A leakage test that has never failed proves little.
- Weight a baseline exactly like the number beside it.
