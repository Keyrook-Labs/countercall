# CounterCall

**VALORANT & Game Changers Operator Profiler, Utility-to-Op Sync, and 10-Second Counter-Strat Workbench for Cloud9 Coaches.**

[![Category 1](https://img.shields.io/badge/Cloud9%20x%20JetBrains-Category%201%20VAL%2FGC-009EE3?style=flat-square)](https://cloud9.devpost.com/)
[![JetBrains Tools](https://img.shields.io/badge/Built%20with-JetBrains%20Air%20%26%20IDE-6B57FF?style=flat-square)](docs_dev/JETBRAINS_AI_WORKFLOW.md)
[![Tests](https://img.shields.io/badge/Tests-19%20Passing-22C55E?style=flat-square)](#run-tests)
[![Spatial Honesty](https://img.shields.io/badge/Spatial-Cast%20Origin%20%2B%20Aim%20Ray-F59E0B?style=flat-square)](docs_dev/METHODOLOGY.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-334155?style=flat-square)](LICENSE)

> **Built for Cloud9 × JetBrains: Sky's The Limit 2026 (Category 1: VALORANT / Game Changers)** — unifying both featured blueprints (*Utility Placement & Ability Analysis Engine* + *Operator Tendency & Sniper Profiler*) into a coach-first decision console with strict **out-of-sample walk-forward validation**.

---

## Why CounterCall?

During a 30-second tactical timeout or pre-match prep, coaches cannot read 40 disconnected spreadsheets. They need **three answers in 10 seconds** backed by sample sizes and repeatability:

1. **Where does their Operator anchor — and when can they afford it?**
   Tracks every `operator`, `outlaw`, and `marshal` round by player, agent, economy threshold (median & P25 team loadout), first-kill / first-death rate, Wilson 95% confidence interval, and clustered engagement callouts.
2. **Which teammate utility sets up that Operator peek (`Op + Utility Sync`)?**
   Joins GRID's `val-ability-supplements` (3D caster position + unit aim direction at exact cast millisecond) within `±6.5s` of sniper actions to expose recurring **live tells** (e.g., an early Omen smoke or Cypher Spycam that reliably signals an active sniper lane).
3. **Will that habit actually repeat in the next series?**
   Every team-map view and corpus-wide benchmark runs **chronological walk-forward validation**: predicting the next unseen series strictly from prior series, never leaking future rounds.

---

## Measured Corpus Benchmark (All 817 Valid GRID VALORANT Series)

Reproducible on your local clone of `cloud9esports/stl-hackathon-2026-grid-starter` with `python -m engine.ingest && python -m engine.benchmark`:

| Metric | Measured Result | Notes |
|---|---|---|
| **Corpus Coverage** | **817 valid series** · **160 teams** · **81,270 team-rounds** | VCT Americas, Masters Toronto, & all Game Changers splits (2025–2026) |
| **Spatial Ability Casts Joined** | **1,012,110** casts | Exact `grid_event_id` join to `val-ability-supplements` (cast origin + aim ray) |
| **Sniper Rounds Profiled** | **19,352** sniper rounds (Operator / Outlaw / Marshal) | Plus **14,090** indexed 2D round replays |
| **Next-Series Operator Spot Repeatability (Top-2)** | **52.8%** (`666/1,262` next-series across 470 cohorts) | 95% Wilson CI `50.0%–55.5%` · **+25.1 pp lift** over random top-2 baseline (`27.7%`) |
| **Next-Series Opening Utility Repeatability (Top-2)** | **87.5%** (`3,645/4,165` next-series across 1,146 cohorts) | 95% Wilson CI `86.5%–88.5%` · **+85.2 pp lift** over random top-2 baseline (`2.3%`) |
| **Interactive Query Latency** | **11.9 ms median** (`11.7–14.8 ms` across 5 runs) | Live SQLite-backed FastAPI report generation on Apple Silicon |

### Real Cloud9 & Cloud9 GC Findings (Measured Locally)
- **Cloud9 (VCT Americas, Haven Defender, `n = 81` rounds across 8 series):** Cloud9 fields an Operator on **37% of all defender rounds** (`30/81`, **62% of full buys**), primarily on **OXY (Jett: 25 rds, Neon: 5 rds)** with a median team loadout trigger of **\$4,680** and a **+7.8 pp round win-rate lift** vs non-Op full buys (`47%` vs `39%`). Omen **Dark Cover from C Site (~3s)** pairs with **23% of Op rounds (`n = 7`)**, while Cypher **Spycam at C Site (`n = 9`, 99% aim coherence)** anchors the opening setup.
- **Cloud9 GC (Game Changers, Haven & Lotus Defender):** **marceline (Neon)** leads defender Operator duties (`29%` Op rate on Haven Defender, `64%` Op round WR, `64%` sniper FK rate on Haven; `20%` Op rate on Lotus Defender, `64%` Op round WR with **\$5,390–\$5,530** loadout trigger), supported by repeatable early recon/setup casts (`Fade Prowler` / `Cypher Spycam`).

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

```bash
# Backend unit, statistical, API & license tests (17 tests)
.venv/bin/pytest -v

# Frontend typecheck + license boundary tests (2 tests)
cd web && npm run typecheck && npm test
```

---

## Documentation & JetBrains Workflow

- **[`docs_dev/METHODOLOGY.md`](docs_dev/METHODOLOGY.md)** — Statistical formulas, GRID caveat handling, Op+Utility sync algorithm, and walk-forward validation design.
- **[`docs_dev/JETBRAINS_AI_WORKFLOW.md`](docs_dev/JETBRAINS_AI_WORKFLOW.md)** — **Bonus Prize (*Best AI-Powered Workflow Story*)**: how JetBrains Air, `.idea/` run configurations, and agentic verification loops built CounterCall and caught real production bugs.

---

## Legal Notice

CounterCall is a free, non-commercial hackathon project and is not affiliated with or endorsed by Cloud9 Esports, JetBrains, GRID, or Riot Games. VALORANT is a trademark of Riot Games, Inc. Match data is provided locally via GRID under the Sky's The Limit 2026 Hackathon license and is not redistributed in this repository.
