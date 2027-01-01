import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { printTicket } from '../lib/print/printer';
import { mount } from '../lib/test-support/hooks';
import { useTicketPrinter } from './TicketPrinter';

/** Jira GRW-808, owner D-C — a browser says nothing when printing is cancelled: with no internet the till always asks after its print window. */
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), ...(await import('../lib/test-support/hooks')).hooks }));
vi.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
vi.mock('./SessionProvider', () => ({ useSession: () => null, useAreas: () => ({}) }));
vi.mock('./BranchProvider', () => ({ useBranch: () => ({ choice: null, one: 'mg' }) }));
vi.mock('../lib/use-copy', () => ({ useNewVisitCopy: () => ({}) }));
vi.mock('../lib/offline-receipt', () => ({ asPrinted: (d: unknown) => d, rememberPrinted: vi.fn(), surePrinted: (o: string) => o === 'printed' }));
vi.mock('../lib/print/ticket', async (original) => ({ ...(await original<typeof import('../lib/print/ticket')>()), billTicket: () => ({ lines: [], cut: true }) }));
vi.mock('../lib/print/printer', async (original) => ({ ...(await original<typeof import('../lib/print/printer')>()), printTicket: vi.fn() }));

const job = () => ({
  kot: { number: 0, kind: 'new' as const, tokenNo: null, offlineToken: 'A12', destination: null, takenBy: null, station: null, when: '7:40 pm', items: [{ name: 'Pizza', qty: 1 }], tillSlip: 'A-K12' },
  stationId: null,
  told: vi.fn(),
});
const numbered = (tillSlip: string) => {
  const j = job();
  return { ...j, kot: { ...j.kot, tillSlip } };
};
const print = async (outcome: 'dialog' | 'printed') => {
  vi.mocked(printTicket).mockResolvedValue(outcome);
  const screen = mount(() => useTicketPrinter());
  const j = job();
  await screen.tree.printOfflineSlips([j]);
  await screen.settle();
  return { j, screen, status: () => screen.tree.status };
};
type Ask = { state: string; message: string; yes: () => void; no: () => void };

describe('owner D-C — a kitchen slip through the print window', () => {
  beforeEach(() => void vi.mocked(printTicket).mockReset());

  it('is not yet “printed”: the till asks “Did the kitchen get this order?”', async () => {
    const { j, status } = await print('dialog');
    expect(j.told).not.toHaveBeenCalled();
    expect(status()).toMatchObject({ state: 'kitchen', message: 'offlineSlipAsk' });
  });

  it('Yes → printed, at the time it went to the window', async () => {
    const before = Date.now();
    const { j, screen, status } = await print('dialog');
    (status() as Ask).yes();
    await screen.settle();
    expect(j.told).toHaveBeenCalledWith({ printedAt: expect.any(Date) });
    expect((j.told.mock.calls[0]![0] as { printedAt: Date }).printedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(status().state).toBe('done');
  });

  it('No → “the kitchen did not get it” (FR-5)', async () => {
    const { j, screen, status } = await print('dialog');
    (status() as Ask).no();
    await screen.settle();
    expect(j.told).toHaveBeenCalledWith('no');
  });

  it('a Bluetooth printer that took it is printed, and nothing is asked', async () => {
    const { j, status } = await print('printed');
    expect(j.told).toHaveBeenCalledWith({ printedAt: expect.any(Date) });
    expect(status().state).toBe('done');
  });

  it('a receipt printed right after the slips never takes the question away', async () => {
    vi.mocked(printTicket).mockResolvedValue('dialog');
    const screen = mount(() => useTicketPrinter());
    const j = job();
    const slips = screen.tree.printOfflineSlips([j]);
    const receipt = screen.tree.printReceipt({ lines: [] } as never);
    await Promise.all([slips, receipt]);
    await screen.settle();
    expect(screen.tree.status).toMatchObject({ state: 'kitchen' });
    (screen.tree.status as Ask).yes();
    await screen.settle();
    expect(j.told).toHaveBeenCalledWith({ printedAt: expect.any(Date) });
    expect(screen.tree.status.state).not.toBe('kitchen');
  });

  it('two orders sent before either is answered: both are asked, one after another, each saying which', async () => {
    vi.mocked(printTicket).mockResolvedValue('dialog');
    const screen = mount(() => useTicketPrinter());
    const [a, b] = [numbered('A-K12'), numbered('A-K13')];
    await screen.tree.printOfflineSlips([a]);
    await screen.settle();
    await screen.tree.printOfflineSlips([b]);
    await screen.settle();
    expect(screen.tree.status).toMatchObject({ state: 'kitchen', about: 'A12 · A-K12' });
    (screen.tree.status as Ask).yes();
    await screen.settle();
    expect(a.told).toHaveBeenCalledWith({ printedAt: expect.any(Date) });
    expect(b.told).not.toHaveBeenCalled();
    expect(screen.tree.status).toMatchObject({ state: 'kitchen', about: 'A12 · A-K13' });
    (screen.tree.status as Ask).no();
    await screen.settle();
    expect(b.told).toHaveBeenCalledWith('no');
    expect(screen.tree.status.state).not.toBe('kitchen');
  });

  it('“Print again” on the first keeps its place ahead of the second, which is still asked', async () => {
    vi.mocked(printTicket).mockResolvedValue('dialog');
    const screen = mount(() => useTicketPrinter());
    const [a, b] = [numbered('A-K12'), numbered('A-K13')];
    await screen.tree.printOfflineSlips([a]);
    await screen.tree.printOfflineSlips([b]);
    await screen.settle();
    (screen.tree.status as Ask & { retry: () => void }).retry();
    await screen.settle();
    expect(screen.tree.status).toMatchObject({ state: 'kitchen', about: 'A12 · A-K12' });
    (screen.tree.status as Ask).yes();
    await screen.settle();
    expect(screen.tree.status).toMatchObject({ state: 'kitchen', about: 'A12 · A-K13' });
    expect(b.told).not.toHaveBeenCalled();
  });

  it('the words, in both languages', () => {
    for (const m of [en, hi]) expect((m.print as Record<string, string>).offlineSlipAsk).toBeTruthy();
  });
});
