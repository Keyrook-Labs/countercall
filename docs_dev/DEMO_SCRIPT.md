# CounterCall demo script (2:45)

For a screen recording in **local real-data mode**. The numbers below come from the 817-series cache. The public preview uses invented teams and will not show them.

## Before recording

```bash
cd web && npm run build && cd ..
.venv/bin/uvicorn engine.api:app --host 127.0.0.1 --port 8090
```

- Open `http://127.0.0.1:8090` in a fresh private window at 1920×1080. It should open scouting **Sentinels** with **vs Cloud9** on.
- Confirm there is no "Synthetic demo" pill.
- Keep the video at 3:00 or less.
- Do one rehearsal: hover targets on the map depend on window size.

## Script

| Time | Click / key | Say | On screen |
|---|---|---|---|
| **0:00–0:15** | Nothing | "A coach has 60 seconds in a timeout. CounterCall turns 817 pro series into a call, and shows how much to trust it." | Scout view |
| **0:15–0:35** | `⌘K` → type `Cloud9` → pick **Cloud9** (not GC). Click **Haven** in the map strip. Press `D`. | "Cloud9 on Haven defense, 81 rounds. They buy an Operator on 37% of rounds, 62% of full buys, at a median team loadout of $4,680." | `n=81`, Op rate 37%, $4,680. No self-matchup section |
| **0:35–1:00** | Point to **Operator holders**. Click brief card **2**. Hover the Op-sync marker at C Site. | "OXY holds it, 25 rounds on Jett. Omen's early Dark Cover from C Site pairs with 7 of 30 Op rounds. That is a tell. We draw where it was cast and where he aimed, never where it landed." | OXY Jett 25 rds; floating HUD; fading aim ray |
| **1:00–1:20** | **02 60s Timeout** → press `1` (Full buy) | "Full buy: Op on 62%, interval 47 to 74, against a 37% baseline. The whole interval clears the baseline, so it raises an alert. Omen Dark Cover at C Site is the top opening tell." | High Op alert |
| **1:20–1:45** | **03 Execute Lab** → click **C Long** (T+22s), press **Simulate Execute**. Then click **Mid → B** (T+18s). | "Running C: exposure 91, and every penalty is listed. Running B: exposure 19. This is a heuristic from past positions, not a win probability." | C: `100 − 24 − 15 − 12 − 12 − 11 − 11 − 6 = 9`. B: `100 − 12 − 7 = 81` |
| **1:45–2:00** | `⇧P`, then `Esc` | "Across the pool: Haven 37% and Pearl 38% on defense, Lotus about 1%. The Op habit is map-specific. These are maps played, not veto picks." | Map Pool Matrix |
| **2:00–2:20** | Click the **vs Cloud9** toggle off. `⌘K` → **Cloud9 GC**. Click **Haven**. | "Game Changers, same workflow. marceline on Neon holds 7 of the team's 11 Haven defense Op rounds. Op rounds win 64%, but that is 11 rounds, interval 35 to 85." | 29% Op, marceline Neon, $5,390 |
| **2:20–2:30** | Click **Dossier** | "One printable A4 brief for the matchday folder." | `#/dossier` |
| **2:30–2:45** | **Back** → **Methodology** | "Walk-forward over 817 series: our Operator spot top-2 hits 52.8%. That beats chance at 39.2% and loses to league map meta at 59.9%, so the app shows the sample and interval on each call. Opening utility hits 87.5%, about level with map meta at 86.7%." | Repeatability blocks and map-meta lift table |

## If asked

- Cloud9's Haven Operator-spot walk-forward is 2 of 5, below the 48% chance baseline for that sample. Do not call the A Site anchor predictable.
- Op round win rate (47%) against non-Op full buys (39%) has heavily overlapping intervals. Do not present it as a proven edge.
- The sync pairs casts within ±6.5 s of the sniper's first contact, or cast in the first 15 s when that contact comes by 22 s.
