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

async function mount() {
  window.history.replaceState(null, '', '/?team=SYN-AUR&map=lotus&side=defender');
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
});
