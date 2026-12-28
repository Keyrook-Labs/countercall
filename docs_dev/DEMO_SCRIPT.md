# CounterCall demo script (2:50)

For a screen recording in **local real-data mode**. The numbers below come from the 817-series cache. The public preview uses invented teams and will not show them; its own screens are listed under [Recording the public preview](#recording-the-public-preview-synthetic).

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
| **0:35–1:05** | Point to the **Walk-forward** pill, the **Adaptation** strip under it, then **Operator holders**. Click brief card **2**. Hover the Op-sync marker at C Site. | "Walk-forward first: each series is predicted only from earlier ones. The Op spot prediction held in 2 of 5, under chance, so don't over-trust the anchor. The strip below shows whether they changed between early and recent series. OXY holds the Op, 25 rounds on Jett. Omen's early Dark Cover from C Site pairs with 7 of 30 Op rounds. We draw where it was cast and where he aimed, never where it landed." | Walk-forward pill with hits, interval and chance; Adaptation strip; OXY Jett 25 rds; floating HUD; fading aim ray |
| **1:05–1:25** | **02 60s Timeout** → press `1` (Full buy) | "Full buy: Op on 62%, interval 47 to 74, against a 37% baseline. The whole interval clears the baseline, so it raises an alert. Omen Dark Cover at C Site is the top opening tell." | High Op alert |
| **1:25–1:50** | **03 Execute Lab** → click **C Long** (T+22s), press **Simulate Execute**. Then click **Mid → B** (T+18s). | "Running C: exposure 91, and every penalty is listed. Running B: exposure 19. This is a heuristic from past positions, not a win probability." | C: `100 − 24 − 15 − 12 − 12 − 11 − 11 − 6 = 9`. B: `100 − 12 − 7 = 81` |
| **1:50–2:05** | `⇧P`, then `Esc` | "Across the pool: Haven 37% and Pearl 38% on defense, Lotus about 1%. The Op habit is map-specific. These are maps played, not veto picks." | Map Pool Matrix |
| **2:05–2:25** | Click the **vs Cloud9** toggle off. `⌘K` → **Cloud9 GC**. Click **Haven**. | "Game Changers, same workflow. marceline on Neon holds 7 of the team's 11 Haven defense Op rounds. Op rounds win 64%, but that is 11 rounds, interval 35 to 85." | 29% Op, marceline Neon, $5,390 |
| **2:25–2:35** | Click **Dossier**, scroll once through the pages | "For the matchday folder: one A4 landscape page per map, the open map first and then two more from the pool. Both sides, up to three calls, the timeout table and walk-forward on each." | `#/dossier`, **Page 1 / 3** to **3 / 3** |
| **2:35–2:50** | **Back** → **Methodology** | "Walk-forward over 817 series: our Operator spot top-2 hits 52.8%. That beats chance at 39.2% and loses to league map meta at 59.9%, so the app shows the sample and interval on each call. Opening utility hits 87.5%, about level with map meta at 86.7%." | Repeatability blocks and map-meta lift table |

## Recording the public preview (synthetic)

Say "invented data" early. Open the preview with no query string.

| Click | Say | On screen |
|---|---|---|
| Nothing | "Four series on this map. The last two are predicted from the ones before. The Op spot hit 1 of 2, which is what chance would do. Utility hit 2 of 2. With two tests the intervals are wide." | Aurora Red GC · Lotus defense. Walk-forward: **Op spot 1/2** (CI 9–91%, chance 50%), **Utility 2/2** (CI 34–100%, chance 58%) |
| Point at **Adaptation** | "Early series against recent ones. Their Op rate is steady, 35% to 30% on 20 rounds each. The top perch moved from A Door to A Stairs, but that is one series, and the app says so." | **Op buy steady** 35% → 30%; **#1 perch shifted** A Door 3/7 → A Stairs 3/6; *A Stairs comes from S3 alone* |
| Replay list → third entry (**S2 · R16 vs Stratos Nova GC · Op**), then the red diamond on the round clock, then **▶** | "Every cast, kill and plant has its own marker. This jumps to 1.5 seconds before their Op makes contact." | Event strip: **Valk Operator First Contact @ A Door** at T+13.2s |
| **Exit replay** → **Dossier** | "One A4 landscape page per map. Each side shows recorded Operator aim, not range, its own walk-forward score, and what changed between early and recent series." | 3 pages: **Lotus**, **Ascent**, **Haven**. Defense and attack wedges; walk-forward for both sides over 4 series; **Early vs recent** table under each side |
| **Back** → **Methodology** | "Across the invented league the Op spot hits 80% against 74% chance. That is a small edge, and the app says so." | Operator spot 80% (n=30), utility 93% (n=42) |

Aurora's and Helios Five's primary maps each have four series. A map-side with fewer than three shows the league score, labelled as such.

## If asked

- The Adaptation strip is descriptive. It splits the series by date and counts; it does not forecast. Read the real-data values off the screen at rehearsal; they are not listed in this script.
- Cloud9's Haven Operator-spot walk-forward is 2 of 5, below the 48% chance baseline for that sample. Do not call the A Site anchor predictable.
- Op round win rate (47%) against non-Op full buys (39%) has heavily overlapping intervals. Do not present it as a proven edge.
- The sync pairs casts within ±6.5 s of the sniper's first contact, or cast in the first 15 s when that contact comes by 22 s.
