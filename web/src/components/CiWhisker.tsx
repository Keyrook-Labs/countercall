import React from 'react';
import type { WilsonCI } from '../types';

export type WhiskerTone = 'threat' | 'tell' | 'valid' | 'c9' | 'neutral';

interface CiWhiskerProps {
  ci: WilsonCI | null | undefined;
  baseline?: number | null;
  tone?: WhiskerTone;
  readout?: 'full' | 'rate' | 'none';
  width?: number;
  label?: string;
}

const W_DEFAULT = 64;
const H = 12;

export const CiWhisker: React.FC<CiWhiskerProps> = ({
  ci,
  baseline = null,
  tone = 'neutral',
  readout = 'full',
  width = W_DEFAULT,
  label = 'Rate',
}) => {
  const empty = !ci || ci.n === 0;
  const x = (r: number) => Math.max(0, Math.min(1, r)) * width;
  const aria = empty
    ? `${label}: no sample`
    : `${label} ${Math.round(ci.rate * 100)}%, 95% CI ${Math.round(ci.low * 100)} to ${Math.round(ci.high * 100)}%, n=${ci.n}` +
      (baseline !== null ? `, baseline ${Math.round(baseline * 100)}%` : '');

  return (
    <span className={`ciw ciw-${tone}`} role="img" aria-label={aria} title={aria}>
      <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} aria-hidden="true">
        <line className="ciw-track" x1={0} y1={H / 2} x2={width} y2={H / 2} />
        {!empty && (
          <>
            <rect className="ciw-int" x={x(ci.low)} y={H / 2 - 2} width={Math.max(1.5, x(ci.high) - x(ci.low))} height={4} />
            <line className="ciw-rate" x1={x(ci.rate)} y1={1} x2={x(ci.rate)} y2={H - 1} />
          </>
        )}
        {baseline !== null && <line className="ciw-base" x1={x(baseline)} y1={0} x2={x(baseline)} y2={H} />}
      </svg>
      {readout !== 'none' && (
        <span className="ciw-readout num">
          {empty ? (
            'n=0'
          ) : readout === 'rate' ? (
            `${Math.round(ci.rate * 100)}%`
          ) : (
            <>
              {Math.round(ci.rate * 100)}%
              <small>
                {' '}
                {Math.round(ci.low * 100)}–{Math.round(ci.high * 100)} · n={ci.n}
              </small>
            </>
          )}
        </span>
      )}
    </span>
  );
};
