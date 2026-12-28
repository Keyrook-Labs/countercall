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
| `.idea/countercall.iml` | Marks `engine/` and `web/src/` as sources and `tests/` as tests; excludes `.venv/`, `.cache/`, `web/node_modules/` and `web/dist/` |

Excluding `.cache/` keeps the IDE from indexing a SQLite file of about 450 MB. `.gitignore` is what keeps GRID data out of git.

`AGENTS.md` at the repository root gives every agent the same hard rules: no GRID data in git, cast origins and aim rays only, sample size and Wilson interval on every insight, a synthetic-only public build.

## JetBrains Air workflow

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

## What we learned

- Write the rule an agent must not break into `AGENTS.md`, then write a check for it.
- Give parallel streams a typed contract (schema, JSON report) so their changes can be reviewed separately.
- Unit tests did not find the re-seed loop. Driving the real UI did.
- Keep measured numbers next to the command that reproduces them: `python -m engine.benchmark`.
