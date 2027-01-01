# CounterCall — Junie & JetBrains Air Guidelines

## Architecture
- `engine/`: Python FastAPI backend, deterministic VALORANT sniper/utility scouting analytics (`ingest.py`, `analytics.py`, `api.py`, `export_demo.py`), and 5-tool JetBrains Junie stdio MCP server (`mcp_server.py`).
- `web/`: React + TypeScript + Vite tactical scouting frontend (`Scout`, `Timeout`, `Execute`, `Map Pool Matrix`, `Printable A4 Dossier`).
- `docs/`: Static zero-login GitHub Pages demo built with `VITE_STATIC_DEMO=1` from strictly synthetic data (`web/src/data/synthetic-bundle.json`).

## Strict License & Hygiene Boundaries
1. NEVER commit raw or derived official GRID data (`.zst`, `.jsonl`, `.sqlite`, `.cache/`) or real pro team/player names/IDs into `web/src/` or `docs/`.
2. Maintain bit-for-bit parity between `engine/analytics.py` (`evaluate_execute_plan`, `optimize_counter_plan`) and `web/src/api.ts:evaluateExecutePlanClient` + `web/src/lib/counterWhiteboard.ts:optimizeCounterPlan`, including the counter geometry and timing in `web/src/lib/sightline.ts`. The shared fixtures are `tests/golden_stress_test.json`, `tests/golden_counter_utility.json`, and `tests/golden_optimizer.json`.
3. Always verify changes with:
   - `.venv/bin/python -m pytest -q`
   - `cd web && npm run typecheck && npm test && npm run build && npm run build:pages`
