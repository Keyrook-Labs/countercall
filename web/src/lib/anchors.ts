/**
 * Labels for how sniper rounds were timed (engine/ingest.py:anchor_source). Only kill, damage and death
 * anchors are contact times; a sniper's own ability cast is never presented as one.
 */
import type { AnchorMix } from '../types';

// The UI says "anchor" for an Op perch, so these rules call the reference time the sniper's time.
export const ANCHOR_RULE =
  "Each sniper round is timed on the sniper's first kill, else first damage, else first own ability cast or death. " +
  'Kill, damage and death times are contact-timed.';

export const PAIR_RULE =
  "Teammate casts pair within ±6.5s of the sniper's time (12s if nothing is recorded), or in the first 15s when it is 22s or earlier.";

/** "3/4 contact-timed". */
export const contactCount = (mix: AnchorMix): string => `${mix.contact}/${mix.contact + mix.cast + mix.fallback} contact-timed`;

/** "3/4 contact-timed · 1 cast-timed" (mirrors engine/analytics.py:anchor_text). */
export function anchorText(mix: AnchorMix): string {
  return [
    contactCount(mix),
    mix.cast ? `${mix.cast} cast-timed` : null,
    mix.fallback ? `${mix.fallback} fallback` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export const isMixed = (mix: AnchorMix | undefined): boolean => !!mix && mix.cast + mix.fallback > 0;

/** Short label for a card: contact timing is claimed only when every round has it. */
export const anchorChip = (mix: AnchorMix): string => (isMixed(mix) ? 'mixed timing' : 'contact-timed');
