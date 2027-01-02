// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SyntheticBundle } from './api';
import bundle from './data/synthetic-bundle.json';
import { evidenceReplayPool } from './lib/selfScout';

const DATA = bundle as unknown as SyntheticBundle;
const FEATURED = '/?view=self-scout&own=SYN-GC&team=SYN-AUR&map=lotus&side=attacker';
const offline = vi.fn(async () => { throw new TypeError('offline'); });
let root: Root | null = null;
let host: HTMLDivElement;

const element = (selector: string) => host.querySelector<HTMLElement>(selector);
const byText = (selector: string, text: string) =>
  [...host.querySelectorAll<HTMLElement>(selector)].find((node) => node.textContent?.includes(text));
const perchCard = '[data-habit-card="ours:op|C Bend"]';
const perchMarker = '[data-habit-id="ours:op|C Bend"]';

async function mount(query: string, respond: typeof fetch) {
  vi.resetModules();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('fetch', respond);
  const { App } = await import('./App');
  window.history.replaceState(null, '', query);
  host = document.body.appendChild(document.createElement('div'));
  await act(async () => {
    root = createRoot(host);
    root.render(<App />);
  });
}

const click = (node: HTMLElement | null | undefined) => act(async () => {
  expect(node).toBeTruthy();
  node!.click();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('Self-Scout workbench', () => {
  it('loads a direct demo link, flips complementary halves and syncs tabs', async () => {
    await mount('/?view=self-scout&own=syn-gc&team=SYN-AUR&map=lotus&side=attacker', vi.fn(async () => { throw new TypeError('offline'); }));
    expect(element('#ss-own-heading')?.textContent).toBe('Stratos Nova GC');
    expect(element('.ss-flag')?.textContent).toContain('READABLE BY OPPONENT');
    expect(host.querySelectorAll('.ss-calls li')).toHaveLength(3);
    expect(element('.ss-own')?.textContent).toContain('DEF');
    expect(new URLSearchParams(location.search).get('own')).toBe('SYN-GC');

    await click(byText('[aria-label="Opponent side"] button', 'DEF'));
    expect(element('.ss-own')?.textContent).toContain('ATK');
    expect(new URLSearchParams(location.search).get('side')).toBe('defender');
    await click(byText('[role="tab"]', 'Scout'));
    expect(new URLSearchParams(location.search).has('view')).toBe(false);
    await click(byText('[role="tab"]', 'Self-Scout'));
    expect(new URLSearchParams(location.search).get('view')).toBe('self-scout');
  }, 20_000);

  it('links cards and keyboard-selectable markers to the exact calibrated vectors', async () => {
    await mount(FEATURED, offline);
    expect(element('.tmap--self-scout image.tmap-img')?.getAttribute('href')).toContain('/2fe4ed3a-450a-948b-6d6b-e89a78e680a9/displayicon.png');
    expect(element('[data-habit-vector="ours:op|C Bend"] .sight-fill')).not.toBeNull();
    expect(element('[data-habit-vector="theirs:op|A Root"] .sight-fill')).not.toBeNull();
    expect(element('[data-habit-vector="theirs:cast|dark-cover|A Main"] line')).not.toBeNull();
    expect(element(`${perchMarker} .ss-map-focus-ring`)).toBeNull();

    await act(async () => element(perchCard)!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    expect(element(`${perchMarker} .ss-map-focus-ring`)).not.toBeNull();
    await act(async () => element(perchCard)!.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })));
    expect(element(`${perchMarker} .ss-map-focus-ring`)).toBeNull();
    await click(element(`${perchCard} .ss-habit-select`));
    expect(element(perchMarker)?.getAttribute('aria-pressed')).toBe('true');

    const castMarker = element('[data-habit-id="ours:cast|rendezvous|C Bend"]')!;
    await act(async () => castMarker.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(castMarker.getAttribute('aria-pressed')).toBe('true');
    expect(element(perchMarker)?.getAttribute('aria-pressed')).toBe('false');
    expect(element('[data-habit-card="ours:cast|rendezvous|C Bend"]')?.classList.contains('is-focus')).toBe(true);

    await click(byText('[aria-label="Self-Scout map filter"] button', 'Opponent Tendencies'));
    expect(element(perchMarker)).toBeNull();
    expect(element('[data-habit-id="theirs:op|A Root"]')).not.toBeNull();
  });

  it('compares both Op buy rates on the same scale alongside the round counts and intervals', async () => {
    await mount(FEATURED, offline);
    const ours = element('.ss-op-meter.is-ours .rate-fill');
    const opponent = element('.ss-op-meter.is-theirs .rate-fill');
    expect(ours?.style.width).toBe('35.42%');
    expect(parseFloat(opponent!.style.width)).toBeCloseTo(16.67);
    expect(ours?.closest('td')?.textContent).toContain('17/48 rounds · 95% CI 23–50%');
    expect(opponent?.closest('td')?.textContent).toContain('8/48 rounds · 95% CI 9–30%');
  });

  it('opens the featured squad replay on defense at T+8.4s and returns to the focused habit', async () => {
    await mount(FEATURED, offline);
    const matchupUrl = location.search;
    const chip = byText(`${perchCard} .ss-watch`, 'Watch S4 · R4 (T+10.4s)')!;
    await click(chip);
    expect(element('.ss-replay-pane h1')?.textContent).toBe('2D Round Replay');
    expect(element('.ss-replay-team')?.textContent).toBe('Stratos Nova GC · Lotus');
    expect(element('.ss-replay-pane .ss-label')?.textContent).toContain('DEF');
    expect(element('.ss-replay-evidence .ss-label')?.textContent).toContain('S4 · R4');
    expect(element('.clock-time')?.textContent).toBe('T+8.4s');
    expect((element('.clock-select') as HTMLSelectElement).value).toBe('241');
    expect(element('[aria-label="Play replay (Space)"]')).not.toBeNull();

    await click(byText('.ss-replay-pane button', 'Back to Self-Scout'));
    expect(element('.ss-replay-pane')).toBeNull();
    expect(element(perchMarker)?.getAttribute('aria-pressed')).toBe('true');
    expect(element(`${perchMarker} .ss-map-focus-ring`)).not.toBeNull();
    expect(document.activeElement).toBe(chip);
    expect(location.search).toBe(matchupUrl);
  });

  it('plays an opponent tendency in the corresponding round from our squad’s side', async () => {
    await mount(FEATURED, offline);
    const opponentCard = '[data-habit-card="theirs:op|A Root"]';
    const watch = byText(`${opponentCard} .ss-watch`, 'Watch S3 · R10 (T+8.6s)');
    const ours = evidenceReplayPool(DATA.reports['SYN-GC|lotus|defender']).find((r) => r.seriesId === '900011' && r.roundNum === 10)!;
    const theirs = evidenceReplayPool(DATA.reports['SYN-AUR|lotus|attacker']).find((r) => r.gameId === ours.gameId && r.roundNum === 10)!;
    expect(ours.id).not.toBe(theirs.id);
    await click(watch);
    expect(element('.ss-replay-team')?.textContent).toBe('Stratos Nova GC · Lotus');
    expect((element('.clock-select') as HTMLSelectElement).value).toBe(String(ours.id));
    expect(element('.clock-time')?.textContent).toBe('T+6.6s');
  });

  it('reports an unplayed map without substituting a squad report', async () => {
    await mount('/?view=self-scout&own=SYN-C9&team=SYN-AUR&map=split', vi.fn(async () => { throw new TypeError('offline'); }));
    expect(element('#ss-own-heading')?.textContent).toBe('Stratos Blue');
    expect(element('.ss-empty')?.textContent).toContain('No squad rounds');
    expect(element('.ss-habit')).toBeNull();
    expect(element('.ss-tendencies')).toBeNull();
  });

  it('copies the watch and exact view link, and exports the same watch as Markdown', async () => {
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const OriginalURL = URL;
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:scouting-pack');
    class TestURL extends OriginalURL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = vi.fn();
    }
    vi.stubGlobal('URL', TestURL);
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('countercall-aurora-red-gc-lotus.md');
    });
    try {
      await mount('/?team=SYN-AUR&map=lotus&side=attacker&view=self-scout&own=SYN-GC', vi.fn(async () => { throw new TypeError('offline'); }));
      await click(byText('.ss-actions button', 'Copy brief'));
      const brief = writeText.mock.calls[0][0];
      expect(brief).toContain('Our Own Predictability Watch');
      expect(brief).toContain('Break our C Bend Op perch');
      expect(brief.length).toBeLessThanOrEqual(2000);

      await click(byText('.ss-actions button', 'Copy view link'));
      const link = new URL(writeText.mock.calls[1][0]);
      expect(link.searchParams.get('view')).toBe('self-scout');
      expect(link.searchParams.get('own')).toBe('SYN-GC');

      await click(byText('.ss-actions button', 'Export Pack (.md)'));
      expect(download).toHaveBeenCalledOnce();
      const markdown = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsText(createObjectURL.mock.calls[0][0]);
      });
      expect(markdown).toContain('## Our Own Predictability Watch');
      expect(markdown).toContain('C Bend Op perch');
    } finally {
      download.mockRestore();
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('audits a locally served squad and compares it with a locally served opponent', async () => {
    const own = { ...DATA.teams.find(t => t.teamId === 'SYN-GC')!, teamId: 'LOCAL-OWN', name: 'Local Fiction Own' };
    const opp = { ...DATA.teams.find(t => t.teamId === 'SYN-AUR')!, teamId: 'LOCAL-OPP', name: 'Local Fiction Opponent' };
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
    const routes = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), location.origin);
      if (url.pathname === '/api/overview') return json({ ...DATA.overview, mode: 'grid_local' });
      if (url.pathname === '/api/teams') return json({ teams: [own, opp] });
      if (url.pathname.endsWith('/maps')) return json({ maps: DATA.teamMaps['SYN-GC'] });
      if (url.pathname === '/api/benchmark') return json(DATA.benchmark);
      if (url.pathname === '/api/map-pool') return json(DATA.mapPools!['SYN-AUR']);
      if (url.pathname === '/api/matchup') return json(null);
      if (url.pathname === '/api/report') {
        const squad = url.searchParams.get('team_id') === own.teamId ? own : opp;
        const key = squad === own ? 'SYN-GC' : 'SYN-AUR';
        const report = DATA.reports[`${key}|lotus|${url.searchParams.get('side')}`];
        return json({ ...report, team: squad });
      }
      throw new Error('Unexpected endpoint');
    });
    await mount('/?view=self-scout&own=LOCAL-OWN&team=LOCAL-OPP&map=lotus&side=attacker', routes);
    expect(element('#ss-own-heading')?.textContent).toBe(own.name);
    expect(element('#ss-match-heading')?.closest('header')?.querySelector('button')?.textContent).toBe(opp.name);
    expect(element('.demo-pill')).toBeNull();
    expect(element('.ss-deltas')?.textContent).toContain('Newcombe 95% CI');
    expect(routes.mock.calls.map(([url]) => String(url))).toContain('/api/report?team_id=LOCAL-OWN&map=lotus&side=defender&phase_max_t=35');
    await click(byText(`${perchCard} .ss-watch`, 'Watch S4 · R4 (T+10.4s)'));
    expect(element('.ss-replay-team')?.textContent).toBe('Local Fiction Own · Lotus');
    expect(element('.clock-time')?.textContent).toBe('T+8.4s');
    await click(byText('.ss-replay-pane button', 'Back to Self-Scout'));
    expect(element('#ss-own-heading')?.textContent).toBe(own.name);
  });
});
