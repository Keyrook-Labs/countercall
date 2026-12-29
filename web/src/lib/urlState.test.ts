import { describe, expect, it } from 'vitest';
import { buildDossierHash, parseDossierHash } from '../dossier';
import {
  EMPTY_VIEW,
  buildViewLink,
  buildViewPath,
  buildViewSearch,
  parseViewSearch,
  resolveKnown,
  type ViewState,
} from './urlState';

const FULL: ViewState = { ...EMPTY_VIEW, team: 'SYN-AUR', map: 'lotus', side: 'attacker', bucket: 'eco' };

describe('view permalink round-trip', () => {
  it('serializes and parses back to the same state', () => {
    const search = buildViewSearch(FULL);
    expect(search).toBe('?team=SYN-AUR&map=lotus&side=attacker&bucket=eco');
    expect(parseViewSearch(search)).toEqual(FULL);
  });

  it('omits null fields and returns empty string for an empty view', () => {
    expect(buildViewSearch(EMPTY_VIEW)).toBe('');
    expect(buildViewSearch({ ...EMPTY_VIEW, map: 'split' })).toBe('?map=split');
    expect(parseViewSearch('')).toEqual(EMPTY_VIEW);
    expect(parseViewSearch(undefined)).toEqual(EMPTY_VIEW);
  });

  it('keeps unrelated query params and replaces stale view params', () => {
    expect(buildViewSearch({ ...EMPTY_VIEW, map: 'bind' }, '?utm=discord&map=haven&bucket=pistol')).toBe(
      '?utm=discord&map=bind'
    );
  });

  it('normalizes case and side aliases', () => {
    expect(parseViewSearch('?map=Split&bucket=ECO&side=ATK')).toEqual({ ...EMPTY_VIEW, map: 'split', side: 'attacker', bucket: 'eco' });
    expect(parseViewSearch('side=def').side).toBe('defender');
    expect(parseViewSearch('bucket=half-force').bucket).toBe('half_force');
  });
});

describe('view permalink sanitization', () => {
  it('drops unknown buckets, sides and malformed maps/teams', () => {
    const v = parseViewSearch(
      '?team=%3Cscript%3E&map=../../etc&side=sideways&bucket=drop_table'
    );
    expect(v).toEqual(EMPTY_VIEW);
    expect(parseViewSearch('?map=' + 'x'.repeat(80)).map).toBeNull();
    expect(parseViewSearch('?bucket=__proto__').bucket).toBeNull();
    expect(parseViewSearch('?%E0%A4%A=1').map).toBeNull();
  });

  it('resolves well-formed but unknown maps and teams to null so defaults apply', () => {
    const maps = ['lotus', 'haven', 'split'];
    expect(resolveKnown('split', maps)).toBe('split');
    expect(resolveKnown('icebox', maps)).toBeNull();
    expect(resolveKnown(null, maps)).toBeNull();
    expect(resolveKnown('syn-aur', ['SYN-AUR', 'SYN-C9'])).toBe('SYN-AUR');
    expect(resolveKnown('SYN-XXX', ['SYN-AUR'])).toBeNull();
  });

  it('never emits values that fail sanitization', () => {
    expect(buildViewSearch({ ...EMPTY_VIEW, team: 'a b', map: 'Split', side: 'attacker', bucket: 'nope' })).toBe('?map=split&side=attacker');
  });
});

describe('view permalink preserves #/dossier hash routing', () => {
  const hash = buildDossierHash({ teamId: 'SYN-AUR', maps: ['lotus', 'split'], vsTeamId: 'SYN-C9' });

  it('keeps the dossier hash verbatim when syncing the query string', () => {
    const path = buildViewPath({ pathname: '/countercall/', search: '?map=haven', hash }, FULL);
    expect(path).toBe(`/countercall/?team=SYN-AUR&map=lotus&side=attacker&bucket=eco${hash}`);
    const parsedHash = path.slice(path.indexOf('#'));
    expect(parseDossierHash(parsedHash)).toEqual({ teamId: 'SYN-AUR', maps: ['lotus', 'split'], vsTeamId: 'SYN-C9' });
    expect(parseViewSearch(path.slice(path.indexOf('?'), path.indexOf('#')))).toEqual(FULL);
  });

  it('builds an absolute share link to the live coach view', () => {
    expect(buildViewLink({ origin: 'https://example.github.io', pathname: '/countercall/', search: '' }, FULL)).toBe(
      'https://example.github.io/countercall/?team=SYN-AUR&map=lotus&side=attacker&bucket=eco'
    );
  });
});
