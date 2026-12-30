import React, { useState } from 'react';
import { ArrowLeftRight, Pin, Shuffle, X } from 'lucide-react';
import { plural } from '../format';
import type { HazardChange, PinnedPlan, RouteComparison, RouteScore } from '../lib/routeCompare';

const CHANGE_WORD: Record<HazardChange, string> = {
  avoided: 'avoided',
  added: 'added',
  lighter: 'lighter',
  heavier: 'heavier',
  same: 'same',
  past_cap_a: 'now counted',
  past_cap_b: 'past top 8',
};
/** Hazard changes shown before "+n more". */
const CHIPS = 3;

interface Props {
  planA: PinnedPlan | null;
  /** Null while nothing is pinned, or Plan B has fewer than 2 points. */
  comparison: RouteComparison | null;
  /** The live route has 2+ points. */
  canPin: boolean;
  /** A preset differs from both routes. */
  canAlternate: boolean;
  /** Why the one-click comparison chose these two routes; null once either one changes. */
  pickNote?: string | null;
  onPin: () => void;
  onAlternate: () => void;
  onSwap: () => void;
  onClear: () => void;
}

const PlanCell: React.FC<{ name: string; tone: 'a' | 'b'; s: RouteScore }> = ({ name, tone, s }) => {
  const safety = s.safety ?? (s.exposure !== null ? Math.max(0, 100 - s.exposure) : null);
  const barTone = safety === null ? '' : safety >= 70 ? 'is-safe' : safety >= 45 ? 'is-mid' : 'is-danger';
  const rawTotal = Math.max(1, s.opPenalty + s.utilityPenalty + (s.mitigation?.credit ?? 0));
  const opPct = Math.round((s.opPenalty / rawTotal) * 100);
  const utilPct = Math.round((s.utilityPenalty / rawTotal) * 100);
  const creditPct = s.mitigation ? Math.round((s.mitigation.credit / rawTotal) * 100) : 0;
  return (
    <div className={`abx-plan is-${tone}`}>
      <span className="abx-plan-id">
        <span className="abx-tag">
          <i aria-hidden="true" />
          {name}
        </span>
        <span className="abx-route">
          {s.label} · <span className="num">T+{s.pace}s</span>
        </span>
      </span>
      <span className="abx-exp" title="Exposure index of this route at its pace (heuristic, lower is safer)">
        <b className="num">{s.exposure ?? '–'}</b>
        <small>exposure</small>
      </span>
      {safety !== null && (
        <div className={`abx-meter ${barTone}`} role="meter" aria-label={`${name} safety ${safety} of 100`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={safety}>
          <div className="abx-meter-track">
            <span className="abx-meter-fill" style={{ width: `${Math.max(4, Math.min(100, safety))}%` }} />
          </div>
          <span className="abx-meter-val num">{safety}/100</span>
        </div>
      )}
      {s.opPenalty + s.utilityPenalty > 0 && (
        <div className="abx-segbar" title={`Op penalty ${s.opPenalty} · Utility ${s.utilityPenalty}${s.mitigation ? ` · Counter credit −${s.mitigation.credit}` : ''}`}>
          {opPct > 0 && <i className="seg-op" style={{ width: `${opPct}%` }} />}
          {utilPct > 0 && <i className="seg-util" style={{ width: `${utilPct}%` }} />}
          {creditPct > 0 && <i className="seg-credit" style={{ width: `${creditPct}%` }} />}
        </div>
      )}
      {s.safety !== null && <span className="abx-formula num">safety {s.formula}</span>}
      {s.mitigation && (
        <span className="abx-formula num">
          penalties {s.mitigation.rawPenalty} − {s.mitigation.credit} counter credit = {s.mitigation.finalPenalty}
        </span>
      )}
    </div>
  );
};

export const RouteCompare: React.FC<Props> = ({ planA, comparison, canPin, canAlternate, pickNote, onPin, onAlternate, onSwap, onClear }) => {
  const [allChanges, setAllChanges] = useState(false);

  if (!planA) {
    return (
      <section className="abx is-idle" aria-label="Route comparison">
        <button type="button" className="btn btn-quiet" onClick={onPin} disabled={!canPin} title="Keep this route on the map and compare others against it">
          <Pin size={13} /> Pin as Plan A
        </button>
        <button
          type="button"
          className="btn abx-quick"
          onClick={onAlternate}
          disabled={!canPin || !canAlternate}
          title="Compare this route with the safest preset, or with the most exposed one if none is safer"
        >
          <ArrowLeftRight size={13} /> Compare Default vs Alternate
        </button>
      </section>
    );
  }

  const alternate = (
    <button type="button" className="btn btn-quiet" onClick={onAlternate} disabled={!canAlternate} title="Load the next preset as Plan B">
      <Shuffle size={13} /> Compare Alternate
    </button>
  );
  const clear = (
    <button type="button" className="btn btn-quiet" onClick={onClear}>
      <X size={13} /> Clear Plan A
    </button>
  );

  if (!comparison) {
    return (
      <section className="abx" aria-label="Route comparison">
        <p className="abx-wait">
          Plan A pinned: {planA.label} · <span className="num">T+{planA.pace}s</span>. Plot Plan B with 2+ points or load a preset.
        </p>
        <div className="abx-actions">
          {alternate}
          {clear}
        </div>
      </section>
    );
  }

  const { a, b, delta, tone, deltaLabel, headline, basis, sample, hazards, paceShiftSec } = comparison;
  const [value, word] = delta === null ? ['n/a', 'not scored'] : deltaLabel.split(' ');
  const changes = hazards.filter((h) => h.change !== 'same');
  const shown = allChanges ? changes : changes.slice(0, CHIPS);

  return (
    <section className={`abx is-${tone}`} aria-label="Plan A versus Plan B">
      <div className="abx-head">
        <p className="abx-delta" role="status" aria-label={deltaLabel}>
          <b className="num">{value}</b> <span>{word}</span>
        </p>
        <div className="abx-summary">
          <p className="abx-headline">{headline}</p>
          {delta !== null && (
            <p className="abx-stats">
              Penalty points: Op{' '}
              <span className="num">
                {a.opPenalty} → {b.opPenalty}
              </span>
              {a.wedgePenalty + b.wedgePenalty > 0 && (
                <>
                  {' '}
                  (aim wedges{' '}
                  <span className="num">
                    {a.wedgePenalty} → {b.wedgePenalty}
                  </span>
                  )
                </>
              )}{' '}
              · utility{' '}
              <span className="num">
                {a.utilityPenalty} → {b.utilityPenalty}
              </span>{' '}
              · pace{' '}
              <span className="num">
                {paceShiftSec === 0 ? `T+${b.pace}s both` : `T+${a.pace}s → T+${b.pace}s`}
              </span>
            </p>
          )}
          {comparison.floored && (
            <p className="abx-stats">Safety stops at 5, so the delta is smaller than the change in penalty points.</p>
          )}
          <p className="abx-stats abx-basis">
            {basis && `${basis} · `}both routes scored on n={sample.rounds} rds, {plural(sample.series, 'series', 'series')}
          </p>
          {pickNote && <p className="abx-stats abx-pick">{pickNote}</p>}
        </div>
      </div>
      <div className="abx-plans">
        <PlanCell name="Plan A" tone="a" s={a} />
        <PlanCell name="Plan B" tone="b" s={b} />
      </div>
      {changes.length > 0 && (
        <ul className="abx-changes" aria-label="Hazard changes from Plan A to Plan B">
          {shown.map((h) => (
            <li key={h.key} className={h.swing > 0 ? 'is-gain' : h.swing < 0 ? 'is-cost' : ''} title={h.evidence}>
              {h.name} <small>{CHANGE_WORD[h.change]}</small>{' '}
              <b className="num">{h.swing > 0 ? `+${h.swing}` : `−${-h.swing}`}</b>
            </li>
          ))}
          {changes.length > CHIPS && (
            <li className="abx-more">
              <button type="button" className="link" onClick={() => setAllChanges((v) => !v)} aria-expanded={allChanges}>
                {allChanges ? 'Show fewer' : `+${changes.length - CHIPS} more`}
              </button>
            </li>
          )}
        </ul>
      )}
      <div className="abx-actions">
        <button type="button" className="btn" onClick={onSwap}>
          <ArrowLeftRight size={13} /> Swap A ↔ B
        </button>
        {alternate}
        {clear}
      </div>
    </section>
  );
};
