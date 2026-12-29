# CounterCall v1.6.0 · Best AI-Powered Workflow Story

**Cloud9 × JetBrains Sky’s The Limit 2026 · $1,000 JetBrains AI Workflow Bonus**

The first task for Self-Scout was to make the tool answer a coach’s uncomfortable question. If an opponent studies our past series, what habit can they read, and what should we change next match? That made the engineering question testable. Would the same evidence and call appear in the zero-login browser demo and when a coach ran the engine on a local GRID cache?

## Give the agent a contract it can test

The project’s [agent instructions](AGENTS.md) and [Junie guidelines](.junie/guidelines.md) carry the data and evidence rules into the IDE. The task spans Python, TypeScript and the Coach Binder, so a change is complete when the evidence survives those boundaries. The shared [JetBrains run configurations](.idea/runConfigurations/) open the API and web app side by side and run **Pytest Suite** and **Vitest Suite** from the same workspace.

| Task given to the agent | How we can check the result |
| --- | --- |
| Find our repeating habits and attach a concrete adjustment | Python groups distinct rounds by perch or opening cast origin. The flag requires four opportunities, two observed series, and both an observed frequency and a blended score of at least one in three. The UI shows Wilson intervals, recorded aim consistency, and later-series recurrence. [Ledger and holdout](engine/analytics.py) |
| Keep the same coaching answer in Python and the static browser | Four shared golden cases cover a readable perch and setup, an Op-rate gap in each direction, an opening-timing clash, and a missing half. Both suites compare the full results, including exact evidence round links, replay IDs and pre-anchor seek times. [Golden fixture](tests/golden_self_scout.json) · [Python test](tests/test_self_scout.py) · [Vitest test](web/src/lib/selfScout.test.ts) |
| Take a coach from the map to the moment behind a call | The workbench test selects a habit, checks its focus ring on the shared minimap, opens the squad’s replay at the exact seek time, and returns to the selected habit. It also exercises the jump against mocked local API responses. [Workbench test](web/src/App.selfScout.test.tsx) |
| Keep GRID material local while shipping a one-click demo | The exporter builds from a fresh temporary synthetic SQLite database. Pytest compares the checked-in JSON byte for byte with a fresh export and checks demo identities, the built artifact inventory and the git index. [Exporter](engine/export_demo.py) · [Release guards](tests/test_self_scout.py) |

## What changed when we checked the output

- A team can have enough total rounds for a map while still having too few Operator buys to flag a perch. Wilson intervals and the separate opportunity count now sit beside the score, and the audit can still report the squad’s opening utility.
- Two sniper holders can share a buy round. Op-sync evidence counts each eligible round once per pairing, keeps the timing-anchor mix visible, and reports recurrence in later eligible series.
- Historical data can leak through the league prior as well as the team history. The benchmark scores every series at one timestamp before adding any of them to either pool. In the fictional league, **166/192** flagged cases returned in the next eligible series (**86%, Wilson 95% CI 81–91%**). Other eligible cases returned **202/365** times (**55%, Wilson 95% CI 50–60%**). These are pooled results on the scripted demo league.

## Reproduce the workflow

Open the project in a JetBrains IDE and run **Pytest Suite** and **Vitest Suite**. Follow the C Bend habit from its map marker into **Watch S4 · R4 (T+10.4s)**, then return to the audit and export the Markdown pack. The earlier engineering log documents the ingest, rolling validation and layout iterations that established these checks. [30-second judge route](JUDGE.md) · [JetBrains Air engineering log](docs_dev/JETBRAINS_AI_WORKFLOW.md)
