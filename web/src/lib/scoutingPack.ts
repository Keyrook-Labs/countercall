/**
 * Matchday scouting pack: one Markdown opponent prep dossier per team and map, for Notion, Discord or
 * GitHub. Built from the same composition as the A4 dossier, so the two never disagree. Pure: no
 * fetching and no DOM. Every value read from data goes through escapeMd.
 */
import { reportKey } from '../api';
import { pinnedExecuteMarkdown, wfForTag, wfScore, type TimeoutLevel } from '../brief';
import { composeDossier, contactWindow, roundsSeen, sniperShare, type DossierPage, type DossierSide } from '../dossier';
import { ciRange, ciText, money, pct, plural, shortTeam, sideShort, titleCase, wilson } from '../format';
import type { CounterCard, LeagueBenchmark, SelfScoutAudit, TeamMapReport } from '../types';
import { NEEDS_SERIES, oneSeriesNote, perchShare, trendLabel, type HalfRead, type PerchCall } from './adaptation';
import { PAIR_RULE, ANCHOR_RULE, anchorText } from './anchors';
import { calledIn, calledStamp, phaseLabel, type CalloutLog } from './calloutLog';
import { bestPick, type WfRow } from './calibration';
import { escapeMd } from './markdown';
import type { HazardChange, RouteComparison, RouteScore } from './routeCompare';
import { ownWatchMarkdown } from './selfScout';
import { matchingPinnedExecute, type TimeoutExecuteBrief } from './timeoutExecuteHandoff';

export { escapeMd };

type Side = 'defender' | 'attacker';

export interface PinnedComparison {
  teamId: string;
  mapKey: string;
  side: Side;
  result: RouteComparison;
}

export interface ScoutingPackInput {
  team: { teamId: string; name: string };
  vsTeam?: { teamId: string; name: string } | null;
  mapKey: string;
  defense: TeamMapReport | null;
  attack: TeamMapReport | null;
  benchmark?: LeagueBenchmark | null;
  isSynthetic: boolean;
  /** Included only when it belongs to this team and map. */
  comparison?: PinnedComparison | null;
  pinnedExecute?: TimeoutExecuteBrief | null;
  /** Callouts checked off in the 60s timeout. Only this team and map's entries are listed. */
  calloutLog?: CalloutLog;
  ownWatches?: SelfScoutAudit[];
}

export interface ScoutingPack {
  filename: string;
  markdown: string;
}

/** Template tag: the literal parts are our Markdown, every interpolated value is escaped. */
function md(strings: TemplateStringsArray, ...values: unknown[]): string {
  return strings.reduce((out, s, i) => out + s + (i < values.length ? escapeMd(values[i]) : ''), '');
}

const row = (cells: unknown[]) => `| ${cells.map(escapeMd).join(' | ')} |`;
const table = (head: string[], rows: unknown[][]) => [row(head), `|${head.map(() => '---').join('|')}|`, ...rows.map(row)];

const slug = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');

export function packFilename(teamName: string, mapName: string): string {
  return `countercall-${slug(teamName) || 'team'}-${slug(mapName) || 'map'}.md`;
}

const SIDE_TITLE: Record<Side, string> = { defender: 'DEF · their defense', attacker: 'ATK · their attack' };

/** A counter card whose engine evidence has no interval gets the one for its underlying count. */
function cardInterval(report: TeamMapReport, card: CounterCard): string | null {
  if (card.evidence.includes('95% CI')) return null;
  const tag = card.tag.toUpperCase();
  const op = report.operatorProfile;
  if (tag.includes('WATCH')) return `Op rate ${ciText(op.opRateCI)}`;
  const named = (x: { callout: string; abilityLabel: string }) =>
    x.callout === card.focusCallout && card.headline.includes(x.abilityLabel);
  if (tag.includes('SYNC')) {
    const sync = report.pairedUtilitySyncs.find(named);
    return sync ? `paired ${sniperShare(sync.count, op)}` : null;
  }
  const spot = report.utilitySpots.find(named);
  return spot ? `seen in ${roundsSeen(report, spot)}` : null;
}

/** Runs `render` for each side that has a report, and says so for a side that has none. */
function perSide(page: DossierPage, render: (s: DossierSide, report: TeamMapReport) => string[]): string[] {
  return [page.defense, page.attack].flatMap((s) => [
    '',
    `**${SIDE_TITLE[s.side]}**`,
    ...(s.report ? render(s, s.report) : ['No report for this side on this map.']),
  ]);
}

function overview(page: DossierPage, input: ScoutingPackInput): string[] {
  const lines = perSide(page, (s, r) => {
    const sample = r.sample;
    const op = r.operatorProfile;
    const buy = op.operatorRounds > 0 ? money(op.medianTeamLoadoutOnOp) : null;
    return [
      md`- Sample n=${sample.roundsCount} rounds · ${plural(sample.gamesCount, 'map')} · ${plural(sample.seriesCount, 'series', 'series')} (${sample.confidenceTier.toLowerCase()} confidence)`,
      md`- Round win ${ciText(sample.roundWinCI)}`,
      md`- Op rate ${ciText(op.opRateCI)}` + (buy ? md` · median Op buy ${buy} team loadout` : ''),
      md`- Op round win ${ciText(op.opRoundWinCI)} vs full-buy rifle win ${ciText(op.nonOpFullBuyWinCI)}`,
      ...(op.holders.length
        ? op.holders
            .slice(0, 3)
            .map(
              (h) =>
                md`- Holder ${h.player} (${titleCase(h.agent)}, ${h.weapon}): ${plural(h.rounds, 'rd')}, round win ${ciText(h.roundWinCI)}`
            )
        : ['- No sniper rounds recorded on this side.']),
    ];
  });
  const meta = input.benchmark?.mapMeta?.find((m) => m.map === input.mapKey);
  if (meta) lines.push('', md`League map meta on ${page.mapName} (all teams, both sides): Op rate ${ciText(meta.opRateCI)}.`);
  return ['## Opponent overview', ...lines];
}

function walkForward(page: DossierPage, league: WfRow[]): string[] {
  const rows: unknown[][] = [];
  const notes: string[] = [];
  const share = (hits: number, n: number) => `${hits}/${n} (${pct(hits / n)})`;
  const push = (scope: string, w: WfRow) =>
    rows.push([
      scope,
      w.label,
      pct(w.chance),
      share(w.hits, w.n),
      w.metaHits !== null ? share(w.metaHits, w.n) : w.mapMeta !== null ? pct(w.mapMeta) : 'not measured',
      w.blend ? share(w.blend.hits, w.n) : 'not measured',
      ciRange(bestPick(w).ci),
    ]);
  for (const s of [page.defense, page.attack]) {
    for (const w of s.walkForward) push(`${sideShort(s.side)} · this team`, w);
    if (s.walkForwardNote) notes.push(md`- ${sideShort(s.side)}: ${s.walkForwardNote}.`);
  }
  for (const w of league) push('All teams', w);
  const op = league.find((w) => w.label === 'Op spot');
  if (op && op.mapMeta !== null) {
    const rate = op.hits / op.n;
    const verdict = rate > op.mapMeta ? 'beats' : rate < op.mapMeta ? 'trails' : 'matches';
    notes.push(md`- League-wide, team history ${verdict} map meta on Op spots (${pct(rate)} vs ${pct(op.mapMeta)}).`);
    if (op.blend) notes.push(md`- League-wide, the blend of both scores ${pct(op.blend.hits / op.n)} on Op spots.`);
  }
  return [
    '## Walk-forward repeatability vs map meta',
    'Each series is predicted only from earlier ones. A hit means the next series used one of the top-2 picks.',
    'Blend: team history shrunk toward league map meta. All columns score the same held-out series.',
    '',
    ...(rows.length
      ? table(['Scope', 'Habit', 'Chance', 'Team history', 'League map meta', 'CounterCall blend', '95% CI (blend)'], rows)
      : ['No series can be predicted on this map yet.']),
    ...(notes.length ? ['', ...notes] : []),
  ];
}

const opHalf = (h: HalfRead) => `${pct(h.opRateCI.rate)} (95% CI ${ciRange(h.opRateCI)}, n=${h.rounds} rds)`;
const perchHalf = (call: PerchCall | null, h: HalfRead) =>
  call ? `${perchShare(call, h)} (95% CI ${ciRange(wilson(call.count, h.sniperRounds))})` : perchShare(call, h);

function adaptationDelta(page: DossierPage): string[] {
  return [
    '## Chronological adaptation delta',
    ...perSide(page, (s) => {
      const a = s.adaptation!;
      if (a.status === 'needs_series') return [`Early vs recent ${NEEDS_SERIES}; this side has ${a.seriesCount}.`];
      const note = oneSeriesNote(a);
      return [
        '',
        ...table(
          ['Habit', `Early ${a.early.tags}`, `Recent ${a.recent.tags}`, 'Shift'],
          [
            ['Op buy', opHalf(a.early), opHalf(a.recent), trendLabel(a)],
            ['Top perch', perchHalf(a.perch.early, a.early), perchHalf(a.perch.recent, a.recent), a.perch.status],
          ]
        ),
        '',
        md`Op change ${a.separated ? 'beyond' : 'within'} sampling noise.` + (note ? md` ${note}.` : ''),
      ];
    }),
  ];
}

function operatorHazards(page: DossierPage): string[] {
  return [
    '## Operator hazards',
    ANCHOR_RULE,
    ...perSide(page, (s, r) => {
      if (!r.operatorSpots.length) return ['No clustered Op anchor on this side.'];
      return [
        '',
        ...table(
          ['Perch', 'Share (95% CI)', 'Timing window', 'Timed on', 'Series', 'Recorded aim'],
          r.operatorSpots.slice(0, 3).map((o) => [
            o.callout,
            sniperShare(o.count, r.operatorProfile),
            contactWindow(o.p25T, o.p75T),
            o.anchors ? anchorText(o.anchors) : 'not recorded',
            o.seriesCount,
            o.sightline ? `${o.sightline.n}/${o.sightline.total} aims (CI ${ciRange(wilson(o.sightline.n, o.sightline.total))})` : 'no wedge',
          ])
        ),
        ...(s.pooledSnipers ? ['', 'Fewer than 3 Operator rounds: perches pool Operator, Outlaw and Marshal buys.'] : []),
      ];
    }),
  ];
}

function utilityHazards(page: DossierPage): string[] {
  return [
    '## Opening utility hazards',
    'Cast origin and aim ray at cast time. Landing points are not recorded.',
    ...perSide(page, (_s, r) => {
      const out: string[] = [];
      if (r.utilitySpots.length) {
        out.push(
          '',
          ...table(
            ['Cast', 'Cast origin', 'Rounds seen (95% CI)', 'Cast window', 'Series', 'Aim coherence'],
            r.utilitySpots.slice(0, 5).map((u) => [
              `${titleCase(u.agent)} ${u.abilityLabel}${u.isPlaceable ? ' (setup)' : ''}`,
              u.callout,
              roundsSeen(r, u),
              contactWindow(u.p25T, u.p75T),
              u.seriesCount,
              `${Math.round(u.aimCoherence * 100)}%`,
            ])
          )
        );
      } else out.push('No recurring opening cast on this side.');
      if (r.pairedUtilitySyncs.length) {
        out.push(
          '',
          `Paired with the sniper. ${PAIR_RULE}`,
          '',
          ...table(
            ['Cast', 'From → paired perch', 'Paired (95% CI)', 'Median cast', 'Timed on'],
            r.pairedUtilitySyncs.slice(0, 3).map((p) => [
              `${titleCase(p.agent)} ${p.abilityLabel}`,
              p.linkedOpCallout ? `${p.callout} → ${p.linkedOpCallout}` : p.callout,
              sniperShare(p.count, r.operatorProfile),
              `T+${Math.round(p.medianT)}s`,
              p.anchors ? anchorText(p.anchors) : 'not recorded',
            ])
          )
        );
      }
      return out;
    }),
  ];
}

const LEVEL_LABEL: Record<TimeoutLevel, string> = {
  empty: 'No rounds',
  thin: 'Thin sample',
  baseline: 'Baseline',
  lift: 'HIGH OP ALERT',
  below: 'Op below baseline',
  no_lift: 'No clear lift',
};

function counterCalls(page: DossierPage): string[] {
  const voice = page.callouts.map((c, i) => md`${i + 1}. [vs ${c.side}] ${c.say} — ${c.evidence} · ${c.wf}`);
  return [
    '## Timeout counter-calls',
    '',
    '### Voice calls',
    ...(voice.length ? voice : ['No call clears the evidence bar on this map.']),
    '',
    '### Counter-calls by side',
    ...perSide(page, (_s, r) =>
      r.counterCards.length
        ? r.counterCards.slice(0, 3).flatMap((c, i) => {
            const interval = cardInterval(r, c);
            return [
              md`${i + 1}. **${c.headline}** — ${c.action}`,
              md`   - ${c.evidence}` +
                (interval ? md` · ${interval}` : '') +
                md` · ${c.confidence.toLowerCase()} confidence · ${wfScore(wfForTag(r, c.tag))}`,
            ];
          })
        : ['No counter-call clears the evidence bar on this side.']
    ),
    '',
    '### 60s timeout by round state',
    'HIGH OP ALERT = the Op probability CI lower bound clears the all-rounds baseline.',
    ...perSide(page, (s) => [
      '',
      ...table(
        ['Round state', 'n', 'Op probability (95% CI)', 'Call'],
        page.timeoutRows.map((t) => {
          const cell = s.side === 'defender' ? t.defense : t.attack;
          if (!cell) return [t.label, 'n/a', 'n/a', 'Not in this data build'];
          return [
            t.label,
            cell.rounds,
            cell.rounds ? `${pct(cell.opProbCI.rate)} (${ciRange(cell.opProbCI)})` : 'no sample',
            [LEVEL_LABEL[cell.call.level], ...cell.call.lines].join('; '),
          ];
        })
      ),
    ]),
  ];
}

/** What was checked off during the timeout, per side, in the order it was called. */
function calledInTimeout(input: ScoutingPackInput): string[] {
  const sides = (['defender', 'attacker'] as const)
    .map((side) => ({ side, calls: calledIn(input.calloutLog ?? {}, reportKey(input.team.teamId, input.mapKey, side)) }))
    .filter((x) => x.calls.length > 0);
  if (!sides.length) return [];
  return [
    '## Called in the 60s timeout',
    'Checked off on the timeout panel, in the order called. Evidence is as it read at that moment.',
    ...sides.flatMap(({ side, calls }) => [
      '',
      `**${SIDE_TITLE[side]}**`,
      '',
      ...table(
        ['Clock', 'Cue', 'Round state', 'Call', 'Evidence'],
        calls.map((c) => [calledStamp(c.remainingMs), phaseLabel(c.phase), c.situation, c.headline, c.evidence])
      ),
    ]),
  ];
}

const CHANGE_LABEL: Record<HazardChange, string> = {
  avoided: 'avoided by B',
  added: 'added by B',
  lighter: 'lighter on B',
  heavier: 'heavier on B',
  same: 'same',
  past_cap_a: 'on A, past its scored top 8',
  past_cap_b: 'on B, past its scored top 8',
};

function executeComparison(comparison: PinnedComparison, page: DossierPage): string[] {
  const { result: c, side } = comparison;
  const report = (side === 'defender' ? page.defense : page.attack).report;
  const score = (s: RouteScore) => ({
    route: `${s.label} · T+${s.pace}s`,
    exposure: s.exposure ?? 'n/a',
    safety: s.formula,
    hazards: `${s.scored} of ${s.found}`,
    zone: s.opPenalty - s.wedgePenalty,
    wedge: s.wedgePenalty,
    utility: s.utilityPenalty,
  });
  const a = score(c.a);
  const b = score(c.b);
  const changed = c.hazards.filter((h) => h.change !== 'same');
  const shift = c.paceShiftSec === 0 ? 'no change' : `${c.paceShiftSec > 0 ? '+' : '−'}${Math.abs(c.paceShiftSec)}s`;
  return [
    md`## Execute Plan A vs Plan B (scored against their ${sideShort(side)} habits)`,
    md`**${c.deltaLabel}** · ${c.headline}`,
    ...(c.basis ? ['', md`Evidence: ${c.basis}`] : []),
    '',
    ...table(
      ['Measure', 'Plan A', 'Plan B'],
      [
        ['Route', a.route, b.route],
        ['Exposure index (lower is safer)', a.exposure, b.exposure],
        ['Safety score', a.safety, b.safety],
        ['Hazards scored', a.hazards, b.hazards],
        ['Op zone penalty (distance to perch)', a.zone, b.zone],
        ['Op aim-wedge penalty (route crosses recorded aim)', a.wedge, b.wedge],
        ['Utility penalty', a.utility, b.utility],
      ]
    ),
    '',
    ...(changed.length
      ? table(
          ['Hazard', 'Plan A', 'Plan B', 'Change', 'Evidence (95% CI)'],
          changed.map((h) => [
            h.name,
            h.penaltyA ? `−${h.penaltyA}` : '0',
            h.penaltyB ? `−${h.penaltyB}` : '0',
            CHANGE_LABEL[h.change],
            h.evidence,
          ])
        )
      : ['Both plans are scored on the same hazards with the same penalties.']),
    '',
    md`Timing: T+${c.a.pace}s → T+${c.b.pace}s (${shift}).`,
    ...(c.floored ? ['A safety score cannot fall below 5, so the delta is smaller than the change in penalty points.'] : []),
    ...(report
      ? [
          md`Scored on n=${report.sample.roundsCount} rounds (${plural(report.sample.seriesCount, 'series', 'series')}). Heuristic exposure from historical positions, not a win probability; route scores have no walk-forward test.`,
        ]
      : []),
  ];
}

export function buildScoutingPack(input: ScoutingPackInput): ScoutingPack {
  const { team, vsTeam, mapKey, defense, attack, benchmark, isSynthetic } = input;
  const dossier = composeDossier({ team, vsTeam, isSynthetic, benchmark, maps: [{ mapKey, defense, attack }] });
  const [page] = dossier.pages;
  const pinned = input.comparison;
  const comparison =
    pinned && pinned.teamId === team.teamId && pinned.mapKey.toLowerCase() === mapKey.toLowerCase() ? pinned : null;
  const pinnedExecute = matchingPinnedExecute(input.pinnedExecute, team.teamId, mapKey);

  const called = calledInTimeout(input);
  const ownWatch = ownWatchMarkdown((input.ownWatches ?? []).filter((audit) => audit.map === mapKey.toLowerCase()), '##');

  const sections: string[][] = [
    [
      md`# CounterCall scouting pack · ${shortTeam(team.name)} · ${page.mapName}`,
      ...(dossier.watermark ? ['', md`> **${dossier.watermark}**`] : []),
      ...(dossier.vsTeamName ? ['', md`Prep for ${dossier.vsTeamName}.`] : []),
    ],
    overview(page, input),
    ...(ownWatch.length ? [ownWatch] : []),
    walkForward(page, dossier.league),
    adaptationDelta(page),
    operatorHazards(page),
    utilityHazards(page),
    counterCalls(page),
    ...(called.length ? [called] : []),
    ...(comparison ? [executeComparison(comparison, page)] : []),
    ...(pinnedExecute ? [pinnedExecuteMarkdown(pinnedExecute)] : []),
    [
      '---',
      'Wilson 95% CIs · walk-forward = next-series top-2 hit rate · utility is cast origin and aim ray, never a landing spot.',
      '',
      "CounterCall · Cloud9 × JetBrains Sky's The Limit 2026",
    ],
  ];

  return {
    filename: packFilename(shortTeam(team.name), page.mapName),
    markdown: `${sections.map((s) => s.join('\n')).join('\n\n')}\n`,
  };
}
