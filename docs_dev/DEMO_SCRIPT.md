# CounterCall demo script (v1.4, 2:58)

One story, end to end: **Scout → 60s Timeout → Execute Lab Plan A vs Plan B → Coach Binder and scouting pack.** It records the public preview, which runs on an invented league, so no GRID data appears on screen.

## Before recording

```bash
# docs/ is the committed, pre-built synthetic demo
python3 -m http.server 4173 --bind 127.0.0.1 --directory docs
```

- Open `http://127.0.0.1:4173/` in a fresh private window at 1280×800 or larger, with no query string. The [public preview](https://keyrook-labs.github.io/countercall/) works too once v1.4 is deployed.
- It should open **Aurora Red GC · Lotus · DEF** with the **Synthetic demo** pill.
- Keep the video at 3:00 or less. Rehearse once: the timeout clock runs in real time, so the ticks at 0:58, 1:03 and 1:23 follow it.

## Script

| Time | Click / key | Say | On screen |
|---|---|---|---|
| **0:00–0:12** | Nothing | "A tactical timeout is sixty seconds. CounterCall turns a team's history into three calls and shows how far to trust them. The league here is invented; the same code runs on the GRID corpus locally." | Scout view, Synthetic demo pill |
| **0:12–0:38** | Point at **Walk-forward**, then **Adaptation**, then brief card **01** and its **mixed timing** label (hover) | "Each series is predicted only from earlier ones, scored for chance, this team, the league and our blend of the two. The blend got the Op spot one time in two, so hold it loosely. They buy the Operator on 13 of 40 rounds and it shows at A Door. Three of those four sniper rounds are timed on contact and one on the sniper's own cast, and the card says so." | **Op spot** team 1/2, meta 0/2, blend 1/2 (chance 50%), **Utility 2/2**; #1 perch **shifted**; tooltip **3/4 contact-timed · 1 cast-timed** |
| **0:38–0:48** | Replay list → third entry (**S2 · R16 vs Stratos Nova GC · Op**), **▶**, then tab **02 60s Timeout** | "Any round replays from its casts and kills. When the timeout starts, the replay closes itself and the map goes back to perches, sightlines and tells." | Replay plays, then the Op perches, wedges and Op-sync markers return |
| **0:48–0:58** | Press **T** (or **Start 60s Timeout**). Tick **OP ALERT** | "Full buy: Op on 48%, interval 31 to 66, against a 33% baseline. No clear lift, so don't over-react." | Clock running; box ticked, **Called at 0:5x left** |
| **0:58–1:08** | Tick **UTILITY COUNTER** when the clock enters its phase (15s) | "Bait Omen's Dark Cover at A Tree around 13 seconds. It pairs with 23% of their Op rounds, three rounds, so it is a tell and not a rule." | **UTILITY COUNTER** live, ticked and stamped |
| **1:08–1:30** | Tick **EXECUTE CALL** at 35s, then **Copy brief** | "B Main on eighteen, clear B Upper first. All three are stamped with the time left, and the brief fits one Discord message with its evidence." | **3 of 3 called**; **Copied brief** |
| **1:30–1:55** | Tab **03 Execute Lab** → **Compare Default vs Alternate** | "Our default is B Main. Against A Main it is 39 points safer: A Main is 100 minus 86, B Main 100 minus 47. It still adds the B Upper Op zone, and walking into that Op's recorded aim costs 10 of its own. Every number can be checked by hand." | **+39 safer**; `safety 100 − 86 = 14` and `safety 100 − 47 = 53`; **aim wedges 10 → 10** |
| **1:55–2:10** | **Simulate Execute** | "The squad moves along the route and each penalty lights up as it is met. It is a heuristic from past positions, not a win probability." | Penalties light in order, the B Upper aim wedge among them; **Met 4 of 4** |
| **2:10–2:25** | **04 Dossier**, scroll once through the pages | "The Coach Binder: one A4 landscape page per map, both sides, aim wedges, voice calls with sample sizes and intervals." | `#/dossier`, **3 pages**: Lotus, Ascent, Haven |
| **2:25–2:45** | **Export Pack (.md)** (map: Lotus), open the downloaded file | "And the scouting pack for Notion or Discord: hazards with intervals, the three calls we just made, and Plan A against Plan B." | `countercall-aurora-red-gc-lotus.md`: **Called in the 60s timeout**, **Execute Plan A vs Plan B** |
| **2:45–2:58** | Stay on the file, or **Back** → **Methodology** | "On the real 817-series corpus, team history alone loses to map meta on Op spots, 52.8 to 59.9. Our blend matches the meta at 60, and beats both on utility: 89.7 against 87.5 and 86.7." | Methodology drawer (synthetic figures; say the corpus figures are measured locally) |

## If asked

- The preview's numbers are invented. Corpus figures are in the README and reproduce with `python -m engine.ingest && python -m engine.benchmark`.
- Op-sync pairs teammate casts within ±6.5 s of the sniper round's anchor, or in the first 15 s when the anchor is by 22 s. The anchor is contact only for kill, damage and death rounds: 67.2% of cast–sniper pairings on the corpus, with 27.9% on the sniper's own cast and 4.9% on a 12 s fallback.
- The exposure index is a heuristic. Passing within 14.5% of a perch costs 24 or 15; walking into its recorded aim wedge costs 10 (3+ agreeing aims) or 6 on top. Both are ×0.7 outside the timing window.
- The blend weight is not hand-set: `w = n / (n + K)`, with `K` estimated from earlier series before every prediction (Bühlmann–Straub).
- The Adaptation strip splits the series by date and counts. It does not forecast.
- The path is the same in local real-data mode. Read values off the screen at rehearsal, and check the GRID license terms before publishing a recording that shows real data.
