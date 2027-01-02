# CounterCall v1.18.0 · Wave 36 judge walkthrough

**Cloud9 × JetBrains Sky’s The Limit 2026 · Category 1 · VALORANT / Game Changers**

## 30 seconds from an Operator read to a timeout call

[Open Haven defense in Scout](https://keyrook-labs.github.io/countercall/?team=SYN-AUR&map=haven&side=defender). The public demo runs without a login and uses only the fictional league in [engine/synthetic.py](engine/synthetic.py).

| Time | Coach action | What to check |
| --- | --- | --- |
| 0–10s | On the C Site Operator card, click **Counter in Execute Lab →** once. | Both plans use **C Long at T+22s**. Plan A holds the original route. Plan B adds a **200 cr smoke** under the 450 cr cap. |
| 10–20s | Inspect the two hazard rows and the safety score. | The aim wedge drops **10 → 0** and the perch zone **24 → 12**. That explains **46 raw − 22 credit = 24 net** and **54 → 76 safety**, or **+11.0 safety/100cr**. Safety measures historical exposure on a heuristic scale. |
| 20–30s | Click **Send to 60s Timeout**, then **Start 60s Timeout**. | The pinned call keeps the C Long route, smoke timing and spend. Follow **00–15s OP ALERT**, **15–35s UTILITY COUNTER** and **35–55s EXECUTE CALL**. Use the last five seconds to confirm the call. |

Open **Dossier** in the same tab to carry the pin into the **three-page A4 Coach Binder**. Each landscape page covers one map and both sides. The pinned execute appears on the matching map only. Choose **Print / Save A4 PDF** or [preview a fresh three-map binder](https://keyrook-labs.github.io/countercall/#/dossier?team=SYN-AUR&maps=haven,lotus,ascent&vs=SYN-GC). The link carries map selections. Pins stay in the browser session.

## Three ways to check the evidence

1. **Priority-Tiered Utility Pills and Graphic Pool Veto Matrix.** [Open Haven attack](https://keyrook-labs.github.io/countercall/?team=SYN-AUR&map=haven&side=attacker). Enable **Utility** if hidden. Switch among **Top**, **Setups**, **Smokes**, **Flashes**, **Recon** and **Stall**. Top shows up to ten spots and empty categories are disabled. Ability visuals show **Cast Origin & Aim Ray**. Open **Pool** with **Shift+P** to compare the DEF/ATK Wilson intervals and round win rates against the 50% tick. **OP THREAT**, **BAN RISK**, **TARGET** and **CONTEST** summarize played maps. Actual veto choices are unavailable.
2. **60s Timeout LIFT bars.** [Open Lotus attack, Late / clutch](https://keyrook-labs.github.io/countercall/?team=SYN-AUR&map=lotus&side=attacker&bucket=late_clutch). Compare **8/16** rounds with an Op (50%, Wilson 95% CI 28–72%) against **8/48** across the half (17%, CI 9–30%). The lower bound clears the baseline tick, so this row earns **LIFT**. Check **Eco** for the no-sample state.
3. **2D Self-Scout and replay.** [Audit Stratos Nova GC’s Lotus defense against Aurora Red GC’s attack](https://keyrook-labs.github.io/countercall/?team=SYN-AUR&map=lotus&side=attacker&view=self-scout&own=SYN-GC). Select **C Bend Op perch**. It appears in **15/17 Op rounds** (Wilson 95% CI 66–97%), scores **88%** for the next series and repeats in **3/3** later series. **Watch S4 · R4 (T+10.4s)** pauses at **T+8.4s**. Play the contact, then choose **Back to Self-Scout**. The head-to-head Op-rate gap is **+18.8 percentage points** (17/48 vs 8/48, Newcombe 95% CI +1.1 to +35.0).

## Local JetBrains Junie MCP · ten tools

The [Junie configuration](.junie/mcp/mcp.json) starts a local stdio process. GitHub Pages runs the UI independently. For a reproducible demo set `COUNTERCALL_MODE=synthetic` in the client environment. The default `auto` mode prefers a local cache.

| Ask Junie to… | Tools |
| --- | --- |
| Find teams, inspect Operator cards and compare maps | `countercall_overview`, `countercall_scout_team`, `countercall_map_pool` |
| Score the route, then optimize its Smoke/Flash spend | `countercall_stress_test`, `countercall_optimize_plan` |
| Reproduce C Bend with `{"own_team_id":"SYN-GC","opponent_team_id":"SYN-AUR","map":"lotus","side":"defender"}` | `countercall_self_scout` uses **our** side. The web link selects the **opponent's** side. |
| Prepare a full-buy headset call with `{"team_id":"SYN-AUR","map":"haven","side":"defender","budget":450}` | `countercall_timeout_pack` selects the safest preset at 18s, then optimizes it. Here it selects **A Long**, with **29 raw − 13.5 credit = 15.5 net**. Copy `discordBrief` for all three phases in fewer than 2,000 characters. |
| Compile a defensive playbook, compare two teams head-to-head, and verify solver parity | `countercall_defensive_playbook`, `countercall_compare_teams`, `countercall_verify_parity` |

**Wave 36 verification** covered **430 tests** (158 pytest including 60 MCP tests across all 10 tools, 272 Vitest), both stdio entry points, TypeScript and the synthetic Pages build. [Run the tests](README.md#run-tests) · [$1,000 Best AI-Powered Workflow Story](AI_SHOWCASE.md) · [JetBrains engineering log](docs_dev/JETBRAINS_AI_WORKFLOW.md)
