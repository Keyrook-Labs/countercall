// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SyntheticBundle } from './api';
import bundle from './data/synthetic-bundle.json';

const DATA = bundle as unknown as SyntheticBundle;
let root: Root | null = null;
let host: HTMLDivElement;

const element = (selector: string) => host.querySelector<HTMLElement>(selector);
const byText = (selector: string, text: string) =>
  [...host.querySelectorAll<HTMLElement>(selector)].find((node) => node.textContent?.includes(text));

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
    expect(element('.ss-panel:nth-child(2) button')?.textContent).toBe(opp.name);
    expect(element('.demo-pill')).toBeNull();
    expect(element('.ss-deltas')?.textContent).toContain('Newcombe 95% CI');
    expect(routes.mock.calls.map(([url]) => String(url))).toContain('/api/report?team_id=LOCAL-OWN&map=lotus&side=defender&phase_max_t=35');
  });
});
