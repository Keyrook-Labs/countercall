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
| `.idea/runConfigurations/FastAPI_Backend.xml`, `Web_Dev.xml` | Second copies of the API and web configurations; the API copy does not set `STL_DATA_DIR` |
| `.idea/countercall.iml` | Marks `engine/` and `web/src/` as sources and `tests/` as tests; excludes `.venv/`, `.cache/`, `web/node_modules/` and `web/dist/` |

Excluding `.cache/` keeps the IDE from indexing a SQLite file of about 450 MB. `.gitignore` is what keeps GRID data out of git.

`AGENTS.md` at the repository root gives every agent the same hard rules: no GRID data in git, cast origins and aim rays only, sample size and Wilson interval on every insight, a synthetic-only public build.

## JetBrains Air workflow

The repository keeps no JetBrains Air session logs, Junie transcripts or chat exports. This section is the entrant's own account.

We used JetBrains Air alongside CLI coding agents and split the work into three streams with narrow contracts between them:

1. **Data contract and ingest.** Streaming `.zst` parser, session resets, rolled-back maps, and the event-ID join to `val-ability-supplements`. The SQLite output records teammate casts eligible for Op sync within `±6.5s` of the sniper's first contact, plus `0–15s` opening casts when first contact occurs by `22s`.
2. **Statistics.** Wilson and Newcombe intervals, deterministic spatial clustering, aim coherence and chronological walk-forward. Input: the schema. Output: a JSON report.
3. **Coach UI and license boundary.** Tactical map, round replay, timeout and execute tools, and a synthetic bundle for the public preview. Input: the JSON report, typed in `web/src/types.ts`.

## Architecture decisions

| Decision | Alternative | Why |
|---|---|---|
| Build a local SQLite cache once | Parse feeds per request | A Cloud9 Haven report takes about 14 ms from the cache; a full ingest takes minutes |
| One report builder for real and synthetic data | Hand-written demo JSON | The public preview runs the same Python analytics as coach mode, on an invented league |
| Heuristic exposure score with visible arithmetic | A learned win-probability model | A coach can check `100 − 24 − 15 − …`; we have no basis to claim calibrated probabilities |
| Stress-test in both Python and TypeScript | Require a server | The static preview must score routes in the browser; a shared golden fixture pins parity |
| Draw cast origin and aim ray | Estimate landing spots | GRID does not record landing coordinates |

## Six engineering bugs the verification loops caught

**1. SQLite corruption on an ExFAT USB drive.** The first full ingest wrote the cache to an unjournaled ExFAT volume with `PRAGMA journal_mode=OFF`. Ingest reported success and a later query failed with `database disk image is malformed`. The cache moved to local APFS with WAL during the build. `build_cache()` now writes a temporary file, runs `PRAGMA quick_check` and replaces the old cache only if the result is `ok`.

**2. Wilson upper bound of `0.9999999999999999`.** A `pytest` edge case for `k == n` failed on floating-point error. `engine/stats.py` now returns exactly `1.0` at `k == n` and `0.0` at `k == 0`.

**3. Slow ingest.** Profiling showed 121s per 100 series, mostly `json.loads()` on events the analytics never read. A substring pre-filter before parsing plus `ProcessPoolExecutor` brought the full 817-series build to **262.6s** (recorded in the cache's `metadata` table), a **~3.8× speedup** over the **~16.5 min** extrapolated from the previous ingest rate.

**4. Python and TypeScript rounding drift.** An out-of-window Operator hazard is worth 70% of its base penalty. For a base of 15 that is 10.5: Python's `round()` gives 10 and JavaScript's `Math.round()` gives 11. Both engines now use integer floor (`(base * 7) // 10` and `Math.floor((base * 7) / 10)`), and `tests/golden_stress_test.json` is asserted by both `pytest` and `vitest`.

**5. The Clear button that re-seeded forever.** Browser QA found that pressing `Clear` in the execute tool emptied the waypoints, which triggered a `useEffect` watching `waypoints.length === 0`, which restored the default preset. The same loop blocked replay selection from that tab. A ref now records which team, map and side has already been seeded.

**6. Real tokens in the public bundle.** The GitHub Pages build must not contain GRID data. `engine/export_demo.py` refuses to write a bundle containing a forbidden real token, and `pytest` and `vitest` check the bundle and frontend sources again. The guard is a short list of known tokens, so it backs up the main control: the exporter only reads `engine/synthetic.py`.

## v1.0 session notes

v1.0 was written by an AI coding agent (Kiro CLI) working in a terminal, not by Junie and not inside a JetBrains IDE. No IDE session was run, so these notes claim no IDE version, inspections or IDE screenshots. The agent worked under the rules in `AGENTS.md` and `.junie/guidelines.md`.

| Change or finding | How it was checked |
|---|---|
| **Replay labels repeated.** 27 of the 54 demo map-sides listed identical entries, the same round against the same opponent from two series. Labels now start with a series tag | A Vitest test renders the real dropdown for all 54 map-sides; pytest checks that no series and round repeat, in the bundle and in a freshly built league |
| **Adaptation delta.** Python adds per-series totals to the report; `web/src/lib/adaptation.ts` splits them by date and counts | Vitest covers the split, the steady threshold, ties and the under-4-series case; pytest reconciles the totals against SQL on every demo map-side |
| **A shift resting on one series.** On the default view the #1 perch reads *shifted* only because of the third series | Seen while reading the generated values; the view now says `A Stairs comes from S3 alone` |
| **Dossier pages already too full.** Two pages ran 5px past the footer and two tables spilled 1px sideways in v0.9, with all tests passing | Measuring all 27 demo dossier pages in headless Chrome found both; spacing was tightened, and the new table went under each side column because the right column had no room |
| **Old bundles piling up.** `build:pages` writes outside the Vite root, so it does not empty `docs/assets` | Noticed in `git status` after several builds; the stale hashed files were deleted |

One command chain gates a change: `.venv/bin/pytest -q`, then `cd web && npm run typecheck && npm test && npm run build && npm run build:pages` (47 pytest and 121 Vitest tests at v1.0). The **Pytest Suite** and **Vitest Suite** run configurations call the same two suites.

## What we learned

- Write the rule an agent must not break into `AGENTS.md`, then write a check for it.
- Give parallel streams a typed contract (schema, JSON report) so their changes can be reviewed separately.
- Unit tests did not find the re-seed loop. Driving the real UI did.
- Keep measured numbers next to the command that reproduces them: `python -m engine.benchmark`.

## v1.1 session notes

v1.1 was also written by Kiro CLI in a terminal. No JetBrains IDE session was run.

| Change or finding | How it was checked |
|---|---|
| **A capped hazard is not an avoided one.** The stress-test scores only the top 8 hazards, and 53 of 203 demo preset routes meet more. Diffing the two scored lists would report a hazard as avoided while the route still met it | Hazard collection was split out of the evaluator (the golden fixture still passes), and a test with a nine-hazard route requires *past top 8* |
| **Scouting pack escaping.** Team, player and callout names go into Markdown that may be pasted into Discord or GitHub | A test feeds mentions, links, HTML, pipes and newlines through every name field and checks that the tables stay rectangular |
| **Real UI, not only units** | A scripted headless Chrome run at 1280×800 against the built `docs/`: pin, swap, clear, team/map/side resets and both exports, with no console or HTTP errors |

The same command chain gates the change (47 pytest and 160 Vitest tests at v1.1).

## v1.2 session notes

v1.2 was also written by Kiro CLI in a terminal. No JetBrains IDE session was run.

| Change or finding | How it was checked |
|---|---|
| **The first compare click usually read riskier.** v1.1 loaded the next preset card as Plan B, which read riskier on 34 of 54 demo map-sides and tied on 8 | A Vitest test runs the new pick from every preset, and a hand-drawn route, on all 54 map-sides: it is never riskier, and reads safer whenever a score differs |
| **A check-off must record the words said.** A tick is keyed to the phase and its headline, so changing the round state or pace cannot mark an unsaid line as called | Vitest covers ticking, team/map/side scope, clock stamps, and the pack and brief with hostile values |
| **Real UI on the built `docs/`** | A scripted headless Chrome run at 1280×800: first click, swap, the list across side, map and tab switches, both exports, Scout and Dossier, with no console or HTTP errors |

The same command chain gates the change (47 pytest and 188 Vitest tests at v1.2).
