# CounterCall v1.10.0 · 30-Second Judge Fast-Path

**Cloud9 × JetBrains Sky’s The Limit 2026 · Category 1 · VALORANT / Game Changers · Wave 17**

[Open the synthetic Haven Execute Lab](https://keyrook-labs.github.io/countercall/?team=SYN-AUR&map=haven&side=defender&view=execute)

| Time | What to look for |
| --- | --- |
| **0–10s** | Choose **C Long** and click **Optimize (≤450 cr)**. CounterCall deterministically evaluates 1- and 2-piece Smoke/Flash combos, auto-pins the baseline route (`54 safety`) as **Plan A**, and applies the budget-optimal C Site smoke (`200 cr · +11.0 safety/100cr`). |
| **10–20s** | Read the live Plan A → Plan B diff: **+22 safer** (`54 → 76`), C Site wedge **10 → 0**, perch zone **24 → 12**, and exact arithmetic **46 raw − 22 credit = 24 penalty**. |
| **20–30s** | Click **Send to 60s Timeout** (or **Copy Comms Call**). The timestamped counter-play + economy (`200 cr · +11.0 safety/100cr`) pins beneath the 60-second clock and carries straight into **Export Pack (.md)**, `<2,000`-char Discord brief, and the 1-page A4 **Coach Binder (`#/dossier`)**. |

## Self-Scout and evidence replay

[Open the zero-login Lotus Self-Scout](https://keyrook-labs.github.io/countercall/?team=SYN-AUR&map=lotus&side=attacker&view=self-scout&own=SYN-GC)

| Time | What to look for |
| --- | --- |
| **0–10s** | Select **C Bend Op perch** to focus its recorded aim wedge on the Lotus map. Stratos Nova GC used it in **15/17 Op rounds** (Wilson 95% CI **66–97%**). It has an **88%** next-series score and recurred in **3/3** later series. |
| **10–20s** | Click **Watch S4 · R4 (T+10.4s)**. **2D Round Replay** pauses on Stratos Nova GC’s defense at **T+8.4s**, two seconds before the recorded contact. Press **Play** to see it, then choose **Back to Self-Scout** to return to the focused perch. |
| **20–30s** | Find Aurora Red GC’s cyan **A Root** perch and **A Main Dark Cover** on the map. **Head-to-Head Matchup Delta** shows an Op buy-rate gap of **+18.8 pp** (Newcombe 95% CI **+1.1 to +35.0 pp**). The action calls cover A Root, the Dark Cover pairing, and rotating our first contact from C Bend to A Door. |

Pick **60s Timeout** to turn the opponent report into a timed call sequence. In **Execute Lab**, **Compare Default vs Alternate** shows how a changed route and pace affect exposure to historical aim wedges and utility.

Use **Copy brief** for a Discord-sized note or **Export Pack (.md)** for evidence from both halves. Both include **Our Own Predictability Watch**. Open **Dossier** for the A4 landscape Coach Binder.

The public demo uses the fictional league in [`engine/synthetic.py`](engine/synthetic.py). The same report and Self-Scout calculations run against a licensed local GRID cache. Ability visuals show **Cast Origin & Aim Ray**. Opening utility timing compares medians from historical halves.

For the **$1,000 Best AI-Powered Workflow Story**, see the [AI showcase](AI_SHOWCASE.md) and the [JetBrains engineering log](docs_dev/JETBRAINS_AI_WORKFLOW.md).
