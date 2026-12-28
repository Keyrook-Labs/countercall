# AGENTS.md — CounterCall (Cloud9 x JetBrains Sky's The Limit 2026)

## Hard Rules
1. **Never commit GRID data** (`.zst`, `.jsonl`, `meta/`, `series.csv`, derived `.sqlite`/`.parquet`/`.json` extracted from GRID feeds) into this repository. Keep GRID data outside the repo (`STL_DATA_DIR`) and write derived caches to an ignored directory (`COUNTERCALL_CACHE_DIR`).
2. **Honest spatial claims only**: GRID `val-ability-supplements` gives the caster's 3D `position`, `view` direction, and `velocity` at the exact cast moment — NEVER the landing coordinates. Always label visuals as **Cast Origin & Aim Ray**, never invented landing spots.
3. **Always show evidence**: Every coach insight must display sample size (`n` rounds / series), Wilson 95% confidence interval, and held-out / walk-forward repeatability where applicable.
4. **Separate demo vs real data**: Public static builds (`docs/index.html`) must use 100% synthetic league data (`engine/synthetic.py`) with zero GRID IDs, team names, player names, or raw statistics.
5. **Check before committing**: Run `git ls-files | grep -Ei '\.(zst|jsonl|parquet|sqlite|duckdb)$|stl-hackathon-2026-grid-starter'` (must return empty) and run `pytest` + frontend tests.
