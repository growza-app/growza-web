import { afterEach, describe, expect, it, vi } from 'vitest';
import hi from '../../../messages/hi.json';
import { api } from '../lib/api';
import { findAll, mount, words } from '../lib/test-support/hooks';
import { CountSheet } from './CountSheet';

/** Jira GRW-808, QA round 5 — the count's check screen shows what Finish will save, with the sales since the figure was typed. */
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), ...(await import('../lib/test-support/hooks')).hooks }));
vi.mock('next-intl', async (original) => {
  const actual = await original<typeof import('next-intl')>();
  const messages = (await import('../../../messages/en.json')).default;
  return { ...actual, useLocale: () => 'en', useTranslations: (namespace: string) => actual.createTranslator({ locale: 'en', messages, namespace: namespace as never }) };
});
vi.mock('../../shared/a11y/useDialog', () => ({ useDialog: () => {} }));

afterEach(() => vi.restoreAllMocks());

const count = (stock: number, since: number) => ({
  id: 'c1', locationId: 'mg', startedAt: '2027-01-02T09:00:00Z', startedBy: null, skipped: [],
  lines: [{ materialId: 'milk', name: 'Milk', unit: 'l', stock, counted: 3000, countedAt: '2027-01-02T09:00:00Z', since, after: 3000 + since, difference: 3000 + since - stock, differenceMinor: null }],
});

describe('a count left open while sales went on', () => {
  it('reads the count again and says 3 typed, 0.4 taken off, 2.6 saved', async () => {
    vi.spyOn(api, 'startCount').mockResolvedValue({ count: count(600, 0) } as never);
    vi.spyOn(api, 'openStockCount').mockResolvedValue({ count: count(200, -400) } as never);
    const screen = mount(() => CountSheet({ branchId: 'mg', mayFinish: true, onClose: () => {}, onFinished: () => {} }));
    await screen.settle();
    const check = findAll(screen.tree, (n) => n.type === 'button' && words(n) === 'Check and finish')[0];
    const review = check ?? findAll(screen.tree, (n) => n.type === 'button' && String(n.props.className).includes('prd-footer-save'))[0]!;
    (review.props.onClick as () => void)();
    await screen.settle();
    const shown = words(screen.tree);
    expect(shown).toContain('0.2 → 2.6');
    expect(shown).toContain('You typed 3 L. 0.4 L taken off for sales and waste since. Will save 2.6 L.');
    expect((hi.kitchenStock.count as Record<string, string>).typedUsed).toBeTruthy();
  });
});
