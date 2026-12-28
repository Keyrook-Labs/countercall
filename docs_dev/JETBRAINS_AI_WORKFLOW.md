# AI-Powered Workflow Story — Building CounterCall with JetBrains Air & IDE Tooling

*Companion case study for the **Cloud9 × JetBrains: Sky's The Limit 2026** Bonus Prize (**Best AI-Powered Workflow Story**).*

## Overview

**CounterCall** is a full-stack VALORANT & Game Changers tactical scouting workbench built from scratch for Cloud9 coaches. It ingests 817 real GRID VALORANT series (~1.01M spatial ability casts and 19,352 sniper rounds) into an interactive local FastAPI + React/TypeScript workbench, plus a 0-login synthetic demo on GitHub Pages.

## How JetBrains Tools & Agentic Workflows Accelerated the Build

1. **JetBrains Project Structure & Run Configurations (`.idea/`):**
   - Configured multi-runtime JetBrains run configurations (`.idea/runConfigurations/CounterCall_API.xml`, `CounterCall_Web.xml`, `Pytest_Suite.xml`) so Python 3.15 FastAPI ingestion/analytics and React + TypeScript Vite development run side-by-side in one project workspace.
   - Marked `.venv/`, `.cache/`, and `web/node_modules/` as excluded roots in `.idea/countercall.iml` to keep indexing fast and prevent raw GRID data caches from ever leaking into git indexing.
2. **JetBrains Air Agentic Environment (`/Applications/Air.app`):**
   - Used JetBrains Air alongside CLI coding agents to separate parallel workstreams cleanly:
     - **Stream A (Data Contract & Ingestion):** Streaming `zstd` GRID parser handling `series-!started-game` rollbacks, multi-session feeds, and millisecond joins to `val-ability-supplements`.
     - **Stream B (Statistical Validation):** Exact Wilson 95% intervals, deterministic density-seeded spatial clustering, circular aim-vector coherence, and strict chronological walk-forward validation.
     - **Stream C (Coach UI & Dual-Mode Data Boundary):** Interactive SVG minimap with official Riot UV transforms, 2D round replay scrubber, and a strictly isolated synthetic league bundle for the public GitHub Pages preview.
3. **Real Bugs Caught & Fixed by Agentic Verification Loops:**
   - **Floating-point Wilson upper bound (`0.9999999999999999` vs `1.0`):** Caught immediately by our automated `pytest` edge-case suite (`k == n`) and fixed with exact boundary clamping in `engine/stats.py`.
   - **SQLite corruption on ExFAT external USB drives:** Initial 817-series ingest wrote 432 MB SQLite directly onto an unjournaled ExFAT volume (`PRAGMA journal_mode=OFF`), which passed ingest but failed mid-query with `database disk image is malformed`. Moving the gitignored cache to local APFS with `WAL` journaling and adding an explicit `PRAGMA quick_check` gate at the end of `build_cache()` eliminated silent cache corruption permanently.
   - **6× Ingestion Speedup:** Profiling the first 100 series showed JSON parsing of non-tactical envelopes dominated runtime (`121s / 100 series`). Adding a fast string pre-filter before `json.loads()` plus `ProcessPoolExecutor` across CPU cores cut full 817-series ingestion from ~16 minutes down to ~3.5 minutes.
   - **GRID License Boundary Guardrail:** Both Python (`engine/export_demo.py`) and Vitest (`web/src/api.test.ts`) enforce automated forbidden-token assertions ensuring zero GRID team names, player IDs, or raw match stats can ever enter the public GitHub Pages bundle.
   - **Live Browser QA State-Loop & Visual Density Catch:** Automated browser verification of v0.2 caught an infinite re-seed bug where clicking `Clear` in Interactive Execute Stress-Test triggered a React `useEffect` watching `waypoints.length === 0` and immediately snapped back to the default preset (and blocked replay selection from the Stress-Test tab). Replacing the effect with a per-team/map ref guard fixed both cleanly, while visual inspection led us to strip away generic dark-blue dashboard styling in favor of an uncluttered VCT broadcast carbon palette (`OP` + `SYNC` default layers, `UTILS` toggleable on demand, zero colliding anchor tags).

## Takeaways

Combining JetBrains workspace structure + JetBrains Air agent workflows with hard automated guardrails (unit tests, SQLite integrity checks, coordinate alignment checks, and license boundary tests) let a solo builder ship a verified, corpus-wide pro scouting platform in days instead of weeks — without sacrificing statistical honesty.
