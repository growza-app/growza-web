import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** Jira GRW-800, review of 2026-12-30 — a till that stays open all day must know that its page is kept, not only that it asked. */
let answers: Array<boolean | null>;
let asked = 0;
const active = {
  postMessage: (_m: unknown, [port]: MessagePort[]) => {
    const kept = answers[asked++] ?? null;
    if (kept !== null) port!.postMessage({ kept });
  },
};
const settle = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r));
};
const page = async () => {
  vi.resetModules();
  return import('./keep-shell');
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  asked = 0;
  vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve({ active }) } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('asks at every look until the worker says that it has the page, and then no more', async () => {
  answers = [false, true];
  const till = await page();
  for (let look = 0; look < 4; look += 1) {
    till.keepShell();
    await settle();
  }
  expect(asked).toBe(2);
});

it('a worker from before this story never answers: it is asked again after a while, and the new one at once', async () => {
  answers = [null, null, true];
  const till = await page();
  till.keepShell();
  await settle();
  till.keepShell();
  await settle();
  expect(asked, 'one question at a time').toBe(1);
  await vi.advanceTimersByTimeAsync(90_000);
  await settle();
  till.keepShell();
  await settle();
  expect(asked).toBe(2);
  till.askAgain();
  till.keepShell();
  await settle();
  expect(asked).toBe(3);
  till.keepShell();
  await settle();
  expect(asked, 'kept').toBe(3);
});
