// @vitest-environment jsdom
/** Workbench tab and map switches, driven through the real App on the synthetic bundle. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import App from './App';
import { reportKey, type SyntheticBundle } from './api';
import syntheticBundle from './data/synthetic-bundle.json';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;
const REPORT = BUNDLE.reports[reportKey('SYN-AUR', 'lotus', 'defender')];

let root: Root | null = null;
let host: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // No backend: every request fails, so the app runs on the synthetic bundle.
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('offline'))));
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  // Playback state is checked without advancing frames.
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = '';
  window.localStorage.clear();
});
afterAll(() => vi.unstubAllGlobals());

const q = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const count = (selector: string) => host.querySelectorAll(selector).length;
const withText = (selector: string, text: string) =>
  [...host.querySelectorAll<HTMLElement>(selector)].find((el) => el.textContent!.includes(text))!;
const tab = (label: string) => withText('[role="tab"]', label);
const click = (el: HTMLElement) => act(async () => el.click());

async function waitFor(done: () => unknown): Promise<void> {
  for (let i = 0; i < 50 && !done(); i++) await act(() => new Promise<void>((r) => setTimeout(r, 0)));
  expect(done()).toBeTruthy();
}

async function mount(view = '/?team=SYN-AUR&map=lotus&side=defender') {
  window.history.replaceState(null, '', view);
  host = document.body.appendChild(document.createElement('div'));
  await act(async () => {
    root = createRoot(host);
    root.render(<App />);
  });
  await waitFor(() => q('select[aria-label="Round replay"] option:nth-child(2)'));
}

async function startReplay() {
  const select = q<HTMLSelectElement>('select[aria-label="Round replay"]')!;
  await act(async () => {
    select.value = select.options[1].value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click(q('[aria-label="Play replay (Space)"]')!);
  return select;
}

/** Op perches, sightline wedges and Op-sync tells drawn on the live map. */
const overlays = () => ({
  perches: count('.tmap .tnode-op'),
  wedges: count('.tmap .sight-fill'),
  tells: count('.tmap .tnode-sync'),
});

describe('switching workbench tabs', () => {
  it('leaves a playing replay for the 60s Timeout, showing Op perches, sightlines and utility tells', async () => {
    await mount();
    const select = await startReplay();
    expect(q('.tmap-mode')!.textContent).toBe('Round replay');
    expect(q('[aria-label="Pause replay (Space)"]')).not.toBeNull();
    expect(overlays()).toEqual({ perches: 0, wedges: 0, tells: 0 });
    // Only the tabs that read the live map close it.
    await click(tab('Scout'));
    expect(q('.tmap-mode')!.textContent).toBe('Round replay');

    await click(tab('60s Timeout'));
    expect(q('.tclock')).not.toBeNull();
    expect(q('.tmap-mode')!.textContent).toBe('Cast origin & aim ray');
    expect(q('[aria-label="Exit replay"]')).toBeNull();
    expect(select.value).toBe('');
    const expected = {
      perches: REPORT.operatorSpots.length,
      wedges: REPORT.operatorSpots.filter((s) => s.sightline).length,
      tells: Math.min(6, REPORT.pairedUtilitySyncs.length),
    };
    expect(expected.wedges).toBeGreaterThan(0);
    expect(overlays()).toEqual(expected);
  });

  it('resets the hit pace when the side or map changes, so the last map never sets the next call', async () => {
    await mount();
    const pace = () => q<HTMLInputElement>('input[aria-label="Hit pace in seconds"]');
    const setPace = (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(pace(), value);
        pace()!.dispatchEvent(new Event('input', { bubbles: true }));
      });
    await click(tab('Execute Lab'));
    await waitFor(() => q('.exposure'));
    await setPace('40');
    expect(pace()!.value).toBe('40');

    await click(withText('.seg button', 'ATK'));
    await waitFor(() => q('.pane-sub')?.textContent === 'Lotus · Attack' && q('.exposure'));
    expect(pace()!.value).toBe('18');

    await setPace('30');
    await click(withText('.pool-tile', 'Haven'));
    await waitFor(() => q('.pane-sub')?.textContent === 'Haven · Attack' && q('.exposure'));
    expect(pace()!.value).toBe('18');
    await click(tab('60s Timeout'));
    expect(q('.tcue-execute_call')!.textContent).toContain('on 18s');
  });

  it('scores the whiteboard through map controls, pace changes, plan swaps and tab changes', async () => {
    await mount('/?team=SYN-AUR&map=haven&side=defender&view=execute');
    await waitFor(() => q('.exec-counter-suggest'));
    await click(withText('.exec-card', 'C Long'));
    await click(withText('button', 'Pin as Plan A'));
    await click(withText('button', 'Counter Top Op Wedge'));
    expect(q('.exec-counter-arithmetic')?.textContent).toBe('Raw 46 − 22 counter credit = 24 penalty');
    expect(q('.abx-delta')?.getAttribute('aria-label')).toBe('+22 safer');
    expect(count('.map-smoke')).toBe(1);
    expect(count('.sight.is-smoke-clipped mask')).toBe(1);

    await click(withText('.exec-counter-tool', 'Anti-Op Flash Window'));
    const perch = q('.tnode-op[aria-label*="Flash Window at C Site"]')!;
    await act(async () => perch.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(q('.exec-counter-head .num')?.textContent).toBe('2/2');
    expect(count('.map-flash-burst')).toBe(1);
    expect(q('.exec-counter-arithmetic')?.textContent).toContain('− 22 counter credit');
    const smoke = q('.map-counter.is-smoke')!;
    await act(async () => smoke.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(count('.sight.is-smoke-clipped')).toBe(0);
    expect(q('.exec-counter-arithmetic')?.textContent).toContain('− 5 counter credit');

    await click(withText('button', 'Swap A ↔ B'));
    expect(count('.map-counter')).toBe(0);
    expect(q('.abx-delta')?.getAttribute('aria-label')).toBe('−5 riskier');
    await click(withText('button', 'Swap A ↔ B'));
    expect(count('.map-flash-burst')).toBe(1);
    const pace = q<HTMLInputElement>('[aria-label="Hit pace in seconds"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(pace, '90');
      pace.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(q('.exec-counter-list')?.textContent).toContain('crossing after flash');
    expect(q('.exec-counter-arithmetic')?.textContent).toContain('− 0 counter credit');

    await click(withText('.exec-counter-tool', 'Anti-Op Flash Window'));
    const svg = q<SVGSVGElement>('.tmap-svg')!;
    const pointCount = count('.wp');
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 640, height: 640 } as DOMRect);
    await act(async () => svg.dispatchEvent(new MouseEvent('click', { clientX: 306, clientY: 536, bubbles: true })));
    const transform = q('.map-counter.is-flash')?.getAttribute('transform');
    const [x, y] = transform?.match(/[\d.]+/g)?.map(Number) ?? [];
    expect(x).toBeCloseTo(306, 1);
    expect(y).toBe(536);
    expect(q('.exec-counter-list')?.textContent).toContain('crossing in flash');
    expect(count('.wp')).toBe(pointCount);

    for (const mode of ['Scout', 'Self-Scout']) {
      await click(tab(mode));
      expect(count('.exec-whiteboard, .map-counter, .is-smoke-clipped')).toBe(0);
    }
  });
});
