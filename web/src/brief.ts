import type { TeamMapReport, TimeoutBucket, WalkForwardResult } from './types';
import { ciRange, ciText, dropsBelow, liftsAbove, pct, secs, shortTeam, sideShort } from './format';

export interface Situation {
  key: string;
  label: string;
  hint: string;
}

/** Order defines the 1–9 keyboard shortcuts. */
export const TIMEOUT_SITUATIONS: Situation[] = [
  { key: 'full_buy', label: 'Full buy', hint: 'Rifle / Operator economy' },
  { key: 'half_force', label: 'Half / force', hint: 'Outlaw and force-buy rounds' },
  { key: 'eco', label: 'Eco', hint: 'Save rounds' },
  { key: 'pistol', label: 'Pistol', hint: 'Rounds 1 and 13' },
  { key: 'post_loss', label: 'After loss', hint: 'Round after a lost round' },
  { key: 'post_win', label: 'After win', hint: 'Round after a won round' },
  { key: 'late_clutch', label: 'Late / clutch', hint: 'Rounds 9–12 and 20+' },
  { key: 'op_saved_prev', label: 'Op saved', hint: 'Operator carried over from the previous round' },
  { key: 'all', label: 'All rounds', hint: 'Map-side baseline' },
];

export type TimeoutLevel = 'empty' | 'thin' | 'baseline' | 'lift' | 'below' | 'no_lift';

export interface TimeoutCall {
  level: TimeoutLevel;
  headline: string;
  lines: string[];
  text: string;
}

const MIN_TIMEOUT_ROUNDS = 4;

/** Voice call for a timeout bucket. Every clause is backed by a non-null field; nothing is defaulted. */
export function timeoutCall(
  bucket: TimeoutBucket | null | undefined,
  baseline: TimeoutBucket | null | undefined,
  situationLabel: string
): TimeoutCall {
  if (!bucket || bucket.rounds === 0) {
    const headline = `No ${situationLabel.toLowerCase()} rounds recorded for this map side`;
    return { level: 'empty', headline, lines: [], text: headline };
  }

  const op = bucket.opProbCI;
  const baseRate = baseline && baseline.rounds > 0 ? baseline.opProbCI.rate : null;
  let level: TimeoutLevel;
  let headline: string;

  if (bucket.rounds < MIN_TIMEOUT_ROUNDS) {
    level = 'thin';
    headline = `Thin sample (n=${bucket.rounds}). Lean on the full-map brief`;
  } else if (bucket.key === 'all' || baseRate === null) {
    level = 'baseline';
    headline = `Baseline: Op on ${ciText(op)}`;
  } else if (liftsAbove(op, baseRate)) {
    level = 'lift';
    headline = `High Op alert: ${pct(op.rate)} Op (CI ${ciRange(op)}) vs ${pct(baseRate)} baseline`;
  } else if (dropsBelow(op, baseRate)) {
    level = 'below';
    headline = `Op below baseline: ${pct(op.rate)} (CI ${ciRange(op)}) vs ${pct(baseRate)}`;
  } else {
    level = 'no_lift';
    headline = `No clear lift vs baseline: ${pct(op.rate)} Op (CI ${ciRange(op)}) vs ${pct(baseRate)}`;
  }

  const lines: string[] = [];
  const topOp = bucket.topOpCallouts[0];
  if (topOp && op.k > 0) lines.push(`Op anchor ${topOp.callout} (${topOp.count} of ${op.k} Op rounds)`);
  const fk = secs(bucket.medianFirstKillT);
  if (fk) lines.push(`First kill median ${fk}`);
  if (baseline && bucket.key !== 'all' && liftsAbove(bucket.outlawProbCI, baseline.outlawProbCI.rate)) {
    lines.push(`Outlaw above baseline: ${pct(bucket.outlawProbCI.rate)} (CI ${ciRange(bucket.outlawProbCI)})`);
  }
  const tell = bucket.topOpeningTells[0];
  if (tell) lines.push(`Opening tell ${tell.tell} (${tell.count} rounds)`);

  const text = [headline, ...lines].join('. ') + '.';
  return { level, headline, lines, text };
}

export function wfChip(wf: WalkForwardResult | null | undefined): { label: string; validated: boolean } {
  if (!wf || wf.evaluatedSeries === 0) return { label: 'WF: no prior series', validated: false };
  const label = `WF top-2 ${wf.top2Hits}/${wf.evaluatedSeries}`;
  return { label, validated: wf.status === 'VALIDATED' };
}

export function wfForTag(report: TeamMapReport, tag: string): WalkForwardResult | null {
  const t = tag.toUpperCase();
  if (t.includes('UTILITY') || t.includes('SETUP')) return report.validation.utilityWalkForward;
  if (t.includes('OP')) return report.validation.operatorWalkForward;
  return null;
}

export function scoutBriefMarkdown(report: TeamMapReport): string {
  const op = report.operatorProfile;
  const lines = [
    `**${shortTeam(report.team.name)} · ${report.map.name} ${sideShort(report.side)}**`,
    `n=${report.sample.roundsCount} rounds · ${report.sample.gamesCount} maps · ${report.sample.seriesCount} series`,
    `Op rate ${ciText(op.opRateCI)}`,
    '',
    ...report.counterCards.map((c, i) => {
      const wf = wfChip(wfForTag(report, c.tag));
      return `${i + 1}. **${c.headline}**\n   ${c.action}\n   _${c.evidence} · ${c.confidence} · ${wf.label}_`;
    }),
  ];
  return lines.join('\n');
}

export function timeoutMarkdown(report: TeamMapReport, situationKey: string): string | null {
  const bucket = report.timeoutBuckets?.[situationKey];
  if (!bucket) return null;
  const sit = TIMEOUT_SITUATIONS.find((s) => s.key === situationKey);
  const call = timeoutCall(bucket, report.timeoutBuckets?.all, sit?.label ?? situationKey);
  return [
    `**Timeout · ${sit?.label ?? situationKey} · ${shortTeam(report.team.name)} ${report.map.name} ${sideShort(report.side)}**`,
    `Op ${ciText(bucket.opProbCI)} · round WR ${pct(bucket.winCI.rate)} (${bucket.winCI.k}/${bucket.winCI.n})`,
    call.text,
  ].join('\n');
}
