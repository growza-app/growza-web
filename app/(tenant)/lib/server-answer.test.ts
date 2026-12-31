import { describe, expect, it, vi } from 'vitest';

/** Jira GRW-803 round 3 (#5) — an answer of the server, not `navigator.onLine`, says the internet works. */
describe('server answer', () => {
  it('is 0 until the server answers, then when; each answer is told', async () => {
    vi.resetModules();
    const s = await import('./server-answer');
    expect(s.lastServerAnswer()).toBe(0);
    const heard = vi.fn();
    const stop = s.onServerAnswer(heard);
    s.serverAnswered(1_000);
    expect([s.lastServerAnswer(), heard.mock.calls.length]).toEqual([1_000, 1]);
    stop();
    s.serverAnswered(2_000);
    expect([s.lastServerAnswer(), heard.mock.calls.length]).toEqual([2_000, 1]);
  });

  it('api.ts tells it of an answer that came back, and of nothing else', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('./api.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/fetch\(input, init\)\.then\(\(res\) => \{\s+if \(res\.ok\) serverAnswered\(\);/);
  });
});
