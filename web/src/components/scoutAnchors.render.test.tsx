/** The Scout cards say how the sniper rounds behind them were timed. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { reportKey, type SyntheticBundle } from '../api';
import syntheticBundle from '../data/synthetic-bundle.json';
import { ANCHOR_RULE, PAIR_RULE, anchorText } from '../lib/anchors';
import type { TeamMapReport } from '../types';
import { ScoutPanel } from './ScoutPanel';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;
const REPORT = BUNDLE.reports[reportKey('SYN-AUR', 'lotus', 'defender')];
const noop = () => undefined;

const chips = (report: TeamMapReport) =>
  [
    ...renderToStaticMarkup(
      <ScoutPanel
        report={report}
        matchup={null}
        matchupStatus="off"
        squadName={null}
        focusCallout={null}
        onFocus={noop}
        onCounterInExecute={noop}
        benchmark={BUNDLE.benchmark}
        isDemo
        onOpenMethodology={noop}
      />
    ).matchAll(/<span class="chip ?(chip-mixed)?" title="([^"]*)">(mixed timing|contact-timed)<\/span>/g),
  ].map(([, mixed, title, label]) => ({ mixed: !!mixed, title: title.replace(/&#x27;/g, "'"), label }));

describe('Scout card timing label', () => {
  it('flags cards with cast-timed rounds and gives the counts and rule in the tooltip', () => {
    const [op, sync] = REPORT.counterCards;
    expect(anchorText(op.anchorMix!)).toBe('3/4 contact-timed · 1 cast-timed');
    expect(chips(REPORT)).toEqual([
      { mixed: true, label: 'mixed timing', title: `3/4 contact-timed · 1 cast-timed. ${ANCHOR_RULE}` },
      { mixed: true, label: 'mixed timing', title: `${anchorText(sync.anchorMix!)}. ${ANCHOR_RULE} ${PAIR_RULE}` },
    ]);
  });

  it('claims contact timing only when every round has it', () => {
    const counterCards = REPORT.counterCards.map((c) =>
      c.anchorMix ? { ...c, anchorMix: { contact: 3, cast: 0, fallback: 0 } } : c
    );
    expect(chips({ ...REPORT, counterCards }).map((c) => [c.mixed, c.label])).toEqual([
      [false, 'contact-timed'],
      [false, 'contact-timed'],
    ]);
  });
});
