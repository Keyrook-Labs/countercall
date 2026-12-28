import React from 'react';
import { ArrowRightLeft } from 'lucide-react';
import { ciRange, pct, plural, wilson } from '../format';
import {
  NEEDS_SERIES,
  adaptationSummary,
  oneSeriesNote,
  trendLabel,
  type Adaptation,
  type HalfRead,
  type PerchCall,
} from '../lib/adaptation';

interface Props {
  read: Adaptation;
  onFocus: (callout: string) => void;
}

const shareCI = (call: PerchCall | null, half: HalfRead) => (call ? ciRange(wilson(call.count, half.sniperRounds)) : 'n/a');

/** Early-vs-recent series read, shown under the walk-forward bar. */
export const AdaptationStrip: React.FC<Props> = ({ read, onFocus }) => {
  if (read.status === 'needs_series') {
    return (
      <section className="adapt" aria-label="Opponent adaptation">
        <ArrowRightLeft size={14} aria-hidden="true" />
        <p className="adapt-head">
          <span className="adapt-k">Adaptation</span>
          <span>
            {NEEDS_SERIES} · this map-side has {read.seriesCount}
          </span>
        </p>
      </section>
    );
  }

  const { early, recent, perch } = read;
  const name = (call: PerchCall) => (
    <button type="button" className="link" onClick={() => onFocus(call.callout.split(' / ')[0])}>
      {call.callout}
    </button>
  );
  const share = (call: PerchCall | null, half: HalfRead) =>
    call ? (
      <span className="num">
        {call.count}/{half.sniperRounds}
      </span>
    ) : (
      <>
        no #1 <span className="num">({plural(half.sniperRounds, 'rd')})</span>
      </>
    );
  const held = perch.status === 'held';
  const note = oneSeriesNote(read);

  return (
    <section className="adapt" aria-label="Opponent adaptation, early against recent series" title={adaptationSummary(read)}>
      <ArrowRightLeft size={14} aria-hidden="true" />
      <p className="adapt-head">
        <span className="adapt-k">Adaptation</span>
        <span>
          early {early.tags} vs recent {recent.tags}
        </span>
        <span className="adapt-noise">Op change {read.separated ? 'beyond' : 'within'} sampling noise</span>
      </p>
      <p className="adapt-row">
        <span>Op buy</span>
        <b className={read.trend === 'up' ? 'is-up' : undefined}>{trendLabel(read)}</b>
        <span className="num">
          {pct(early.opRateCI.rate)} → {pct(recent.opRateCI.rate)} · n={early.rounds} → {recent.rounds} rds
        </span>
        <span className="num">
          CI {ciRange(early.opRateCI)} → {ciRange(recent.opRateCI)}
        </span>
      </p>
      <p className="adapt-row">
        <span>#1 perch</span>
        <b>{perch.status}</b>
        <span>
          {perch.early && <>{name(perch.early)} </>}
          {share(perch.early, early)}
          {' → '}
          {/* A held perch is named once. */}
          {!held && perch.recent && <>{name(perch.recent)} </>}
          {share(perch.recent, recent)}
        </span>
        <span className="num">
          CI {shareCI(perch.early, early)} → {shareCI(perch.recent, recent)}
        </span>
      </p>
      {note && <p className="adapt-caveat">{note}.</p>}
    </section>
  );
};
