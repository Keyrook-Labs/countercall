/**
 * What the coach says in each phase of the 60s timeout. Every line is read from a recorded
 * field (with its n and Wilson CI); when a field is missing the phase says so instead of guessing.
 */
import { evaluateExecutePlanClient } from '../api';
import { TIMEOUT_SITUATIONS, timeoutCall, wfScore } from '../brief';
import { sniperShare } from '../dossier';
import { ciText, money, pct, plural, secs, titleCase } from '../format';
import type { PresetRoute } from '../presets';
import type { TeamMapReport, WalkForwardResult } from '../types';
import { anchorText } from './anchors';
import { describeHazard } from './routeCompare';
import type { TimeoutPhaseKey } from './timeoutClock';

export interface CadenceLine {
  phase: TimeoutPhaseKey;
  headline: string;
  detail: string;
  /** Sample, Wilson 95% CI and walk-forward for the post-timeout notes; empty when there is no call. */
  evidence: string;
  /** Map callout to spotlight while this phase is live, if any. */
  callout: string | null;
  empty: boolean;
}

const repeatability = (habit: string, wf: WalkForwardResult) => `${habit} ${wfScore(wf).replace(/^W/, 'w')}`;

export function buildCadence(
  report: TeamMapReport,
  bucketKey: string,
  presets: PresetRoute[],
  pace: number
): Record<TimeoutPhaseKey, CadenceLine> {
  const buckets = report.timeoutBuckets ?? {};
  const bucket = buckets[bucketKey] ?? null;
  const sit = TIMEOUT_SITUATIONS.find((s) => s.key === bucketKey);
  const label = sit?.label ?? bucketKey;
  const op = report.operatorProfile;

  // 00–15s · OP ALERT
  const call = timeoutCall(bucket, buckets.all, label);
  const topOp = bucket?.topOpCallouts[0] ?? null;
  const econ = op.operatorRounds > 0 ? money(op.medianTeamLoadoutOnOp) : null;
  const opAlert: CadenceLine = {
    phase: 'op_alert',
    headline: call.headline,
    detail: bucket
      ? [`${label} · n=${bucket.rounds} rds`, `Op ${ciText(bucket.opProbCI)}`, econ ? `Op buy at ${econ} loadout` : null]
          .filter(Boolean)
          .join(' · ')
      : `No ${label.toLowerCase()} bucket for this map side`,
    evidence:
      bucket && bucket.rounds
        ? `Op ${ciText(bucket.opProbCI)} · ${plural(bucket.seriesCount, 'series', 'series')} · ${repeatability('Op spot', report.validation.operatorWalkForward)}`
        : '',
    callout: topOp?.callout ?? null,
    empty: !bucket || bucket.rounds === 0,
  };

  // 15–35s · UTILITY COUNTER: prefer the cast tied to this bucket's #1 Op anchor, else the most frequent pair.
  const syncs = [...report.pairedUtilitySyncs].sort((a, b) => b.count - a.count || a.callout.localeCompare(b.callout));
  const sync = (topOp ? syncs.find((s) => s.linkedOpCallout === topOp.callout) : undefined) ?? syncs[0] ?? null;
  const t = sync ? secs(sync.medianT) : null;
  const utility: CadenceLine = sync
    ? {
        phase: 'utility_counter',
        headline: `Bait ${titleCase(sync.agent)} ${sync.abilityLabel} @ ${sync.callout}${t ? ` ~${t}` : ''}`,
        detail: `Paired with ${pct(sync.shareOfOpRounds)} of Op rounds · n=${sync.count}${
          sync.linkedOpCallout ? ` · co-occurs with Op at ${sync.linkedOpCallout}` : ''
        }`,
        evidence: [
          `paired ${sniperShare(sync.count, op)}`,
          sync.anchors ? anchorText(sync.anchors) : null,
          repeatability('opening utility (all casts, not pair-specific)', report.validation.utilityWalkForward),
        ]
          .filter(Boolean)
          .join(' · '),
        callout: sync.callout,
        empty: false,
      }
    : {
        phase: 'utility_counter',
        headline: 'No paired teammate cast clears the evidence bar',
        detail: 'Play off the Op anchor read instead',
        evidence: '',
        callout: null,
        empty: true,
      };

  // 35–55s · EXECUTE CALL: lowest-exposure preset route at the current hit pace.
  const scored = presets
    .map((p) => ({ p, r: evaluateExecutePlanClient(report, p.waypoints, pace) }))
    .filter((x) => x.r.safetyScore !== null)
    .sort((a, b) => (b.r.safetyScore ?? 0) - (a.r.safetyScore ?? 0) || a.p.label.localeCompare(b.p.label));
  const best = scored[0] ?? null;
  const first = best?.r.hazards[0] ? describeHazard(report, best.r.hazards[0]) : null;
  const execute: CadenceLine = best
    ? {
        phase: 'execute_call',
        headline: `“${best.p.label} on ${pace}s${best.r.hazards[0] ? `, clear ${best.r.hazards[0].callout} first` : ''}”`,
        detail: `Exposure ${best.r.exposureIndex}/100 (heuristic) · ${best.r.verdictLabel} · safest of ${scored.length} routes`,
        evidence: [
          first ? [first.name, first.evidence].filter(Boolean).join(': ') : null,
          `exposure ${best.r.exposureIndex}/100 (heuristic) on n=${report.sample.roundsCount} rds, ${plural(report.sample.seriesCount, 'series', 'series')}`,
          'route scores have no walk-forward test',
        ]
          .filter(Boolean)
          .join(' · '),
        callout: best.r.hazards[0]?.callout ?? null,
        empty: false,
      }
    : {
        phase: 'execute_call',
        headline: 'No route can be scored on this sample',
        detail: 'Default and play for picks',
        evidence: '',
        callout: null,
        empty: true,
      };

  return { op_alert: opAlert, utility_counter: utility, execute_call: execute };
}
