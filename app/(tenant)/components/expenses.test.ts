import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';
import { EXPENSE_CATEGORIES } from '../lib/api-types';
import { EXPENSE_MAX_MINOR, lastMonthOf } from './ExpenseSheet';

/** Jira GRW-789 — Expenses: what the business spends, salary included. */

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const sheet = src('./ExpenseSheet.tsx');
const report = src('../reports/money/ExpensesReport.tsx');
const quick = src('./QuickExpense.tsx');
const limit = src('./DeskLimit.tsx');
const css = src('../styles/98-expenses.css');

describe('the words', () => {
  const keys = (o: object, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
  it('English and Hindi carry the same keys', () => {
    expect(keys(hi.expenses).sort()).toEqual(keys(en.expenses).sort());
  });
  it('every category has a word, in the same order on screen as the API list (FR-02)', () => {
    expect(Object.keys(en.expenses.categories)).toEqual([...EXPENSE_CATEGORIES]);
    expect(Object.keys(hi.expenses.categories)).toEqual([...EXPENSE_CATEGORIES]);
  });
  it('the same plain words in every kind of business — no salon, kitchen or shop noun', () => {
    expect(Object.values(en.expenses.categories)).toEqual([
      'Rent',
      'Salary',
      'Electricity & water',
      'Supplies',
      'Repairs',
      'Tea & snacks',
      'Transport',
      'Other',
    ]);
  });
  it('the Reports tab is named in all three kinds of Reports', () => {
    for (const d of [en, hi]) {
      expect(d.salonReports.tabs.expenses).toBeTruthy();
      expect(d.restaurantReports.tabs.expenses).toBeTruthy();
      expect(d.shopReports.tabs.expenses).toBeTruthy();
    }
  });
});

describe('salary month', () => {
  it('defaults to the month just gone (AC-01)', () => {
    expect(lastMonthOf('2026-12-12')).toBe('2026-11');
    expect(lastMonthOf('2026-10-01')).toBe('2026-09');
  });
  it('January reaches back into last year (boundary)', () => {
    expect(lastMonthOf('2027-01-05')).toBe('2026-12');
  });
  it('is sent as YYYY-MM, as the API takes it', () => {
    expect(sheet).toContain('body.salaryMonth = month;');
  });
});

describe('the sheet', () => {
  it('caps an amount at ₹10,00,000 and refuses 0 (Validations)', () => {
    expect(EXPENSE_MAX_MINOR).toBe(10_00_000 * 100);
    expect(sheet).toContain("if (paise === null || paise <= 0) return { field: 'amount', text: t('errors.amountMissing') };");
    expect(sheet).toContain("if (paise > EXPENSE_MAX_MINOR) return { field: 'amount', text: t('errors.amountTooBig') };");
  });
  it('review 2026-12-27 — "-50" or "abc" is said as badly written; too many digits as too big; blank or 0 as missing', () => {
    const bad = sheet.indexOf("text: t('errors.amountBad')");
    const big = sheet.indexOf("/^\\d[\\d,]*(\\.\\d{1,2})?$/.test(amount.trim())) return { field: 'amount', text: t('errors.amountTooBig') }");
    const missing = sheet.indexOf("text: t('errors.amountMissing')");
    expect(big).toBeGreaterThan(0);
    expect(sheet).toContain("if (paise === null && amount.trim() !== '') return { field: 'amount', text: t('errors.amountBad') };");
    expect(big).toBeLessThan(bad);
    expect(bad).toBeLessThan(missing);
  });
  it('refuses a day after today, and the date field cannot pick one', () => {
    expect(sheet).toContain("day > today) return { field: 'date', text: t('errors.futureDate') };");
    expect(sheet).toContain('max={today}');
  });
  it('the desk: no Salary chip, no date field, today only, the limit said up front (FR-05)', () => {
    expect(sheet).toContain("EXPENSE_CATEGORIES.filter((c) => !desk || c !== 'salary')");
    expect(sheet).toContain('const day = desk ? today : spentOn;');
    expect(sheet).toMatch(/\{desk \? null : \(\s*<div className="prd-field">\s*<label className="prd-field-label" htmlFor="exp-date">/);
    expect(sheet).toContain("t('deskToday', { amount: money(deskLimitMinor) })");
  });
  it('each of the API refusals says its own rule in plain words', () => {
    for (const code of ['over_desk_limit', 'desk_today_only', 'desk_no_salary']) expect(sheet).toContain(`e.code === '${code}'`);
    expect(en.expenses.errors.overDeskLimit).toBe('The desk can add up to {amount}. Ask the owner or a manager.');
  });
  it('salary asks who and which month; "Someone not in the app" takes a typed name, kept to 80 letters (FR-03)', () => {
    expect(sheet).toContain("<option value={SOMEONE_ELSE}>{t('someoneElse')}</option>");
    expect(sheet).toContain("body.payee = { kind: 'name', name: name.slice(0, 80) };");
    expect(sheet).toContain('maxLength={80}');
    expect(sheet).toContain("else return { field: 'payee', text: t('errors.needPayee') };");
  });
  it('names typed before are offered again (FR-04)', () => {
    expect(sheet).toContain('(payees?.typed ?? []).map((n) =>');
  });
  it('the photo goes up after the save, so a failed upload never costs the expense', () => {
    const save = sheet.indexOf('await api.createExpense');
    const photo = sheet.indexOf('await api.uploadExpensePhoto');
    expect(save).toBeGreaterThan(0);
    expect(photo).toBeGreaterThan(save);
    expect(sheet).toContain("note = t('photoFailed');");
  });
  it('a field error is tied to its field for a screen reader', () => {
    expect(sheet).toContain("aria-describedby={described('amount')}");
    expect(sheet).toContain('role="alert"');
  });
  it('a business with several branches is asked which, when the screen shows them all', () => {
    expect(sheet).toContain('const askBranch = !expense && !locationId && branches.length > 1;');
  });
  it('delete is asked first, and only offered to whoever may change expenses (FR-06)', () => {
    expect(sheet).toContain('{expense && canDelete ? (');
    expect(sheet).toContain('<ConfirmDialog');
    expect(report).toContain('canDelete={mayManage}');
  });
});

describe('Reports › Expenses', () => {
  it('is a tab in every kind of Reports, behind the /reports/expenses route', () => {
    for (const f of ['SalonReports', 'RestaurantReports', 'ShopReports']) {
      const s = src(`../reports/${f}.tsx`);
      expect(s).toContain("(k !== 'expenses' || mayOpen('/reports/expenses'))");
      expect(s).toContain('<ExpensesReport from={dates.fromISO} to={dates.toISO} addSlot={expSlot} />');
    }
  });
  it('shows the total, each category, salary per person and each day (FR-07)', () => {
    for (const k of ["t('total')", 'r.byCategory.map', 'r.salaryByPayee.map', "t('byDayTitle')", "t('listTitle')"]) expect(report).toContain(k);
  });
  it('says who added each one, and opens its bill photo', () => {
    expect(report).toContain("t('addedBy', { name: x.addedBy.name })");
    expect(report).toContain('href={x.photoUrl}');
  });
  it('a deleted expense can be brought back', () => {
    expect(report).toContain('await api.restoreExpense(id);');
    expect(report).toContain('deleted: true');
  });
  it('the desk limit is read by a manager and changed by the owner alone (FR-08)', () => {
    expect(limit).toContain("useMayUse('expense.limit')");
    expect(limit).toContain('{mayChange ? (');
  });
});

describe('Add expense away from Reports', () => {
  it('is in the account menu and the till ⋮, for whoever may add', () => {
    expect(src('./AccountMenu.tsx')).toContain('{expense.mayAdd ? (');
    expect(src('../pos/PosClient.tsx')).toContain("...(expense.mayAdd ? [{ label: tx('add'), onSelect: expense.open }] : []),");
  });
  it('the desk reads its limit when the sheet opens, and with 0 gets no sheet at all', () => {
    expect(quick).toContain("setState(s.deskLimitMinor > 0 ? { limit: s.deskLimitMinor } : 'noDesk')");
    expect(quick).toContain('desk={!full}');
  });
});

describe('344px first', () => {
  it('every control is at least 44px tall', () => {
    for (const sel of ['.exp-input', '.exp-chip', '.exp-add', '.exp-link']) {
      const at = css.indexOf(`${sel} {`);
      expect(at, sel).toBeGreaterThanOrEqual(0);
      expect(css.slice(at, css.indexOf('}', at)), sel).toContain('min-height: 2.75rem;');
    }
  });
  it('type is set in rem, except the 16px that stops iOS zooming a field', () => {
    const px = [...css.matchAll(/font-size:\s*(\d+)px/g)].map((m) => m[1]);
    expect(px).toEqual(['16']);
  });
});

describe('QA 2026-12-12 — another branch picked: say why, not "could not open"', () => {
  const report = src('../reports/money/ExpensesReport.tsx');
  const en = JSON.parse(src('../../../messages/en.json'));
  const hi = JSON.parse(src('../../../messages/hi.json'));
  it('a non-owner on a branch that is not theirs sees their own branch offered, before any report is drawn', () => {
    expect(report).toMatch(/const elsewhere = Boolean\(home && branch && branch !== home\);/);
    expect(report).toMatch(/if \(elsewhere\) \{[\s\S]*?t\('ownBranchOnly', \{ branch: homeName \}\)[\s\S]*?branchContext\.setBranch\(home\)[\s\S]*?\}\s*\n\s*return \(\s*<>\s*<MoneyShell/);
  });
  it('has the words in English and Hindi', () => {
    for (const k of ['ownBranchOnly', 'ownBranchOnlyUnnamed', 'showOwnBranch', 'showOwnBranchUnnamed']) {
      expect(en.expenses[k], k).toBeTruthy();
      expect(hi.expenses[k], k).toBeTruthy();
    }
    expect(en.expenses.ownBranchOnly).toContain('{branch}');
    expect(hi.expenses.showOwnBranch).toContain('{branch}');
  });
});
