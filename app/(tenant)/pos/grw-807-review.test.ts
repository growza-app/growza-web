import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Jira GRW-807 — the code review of 2027-01-01, on the till's own code. */
const flow = readFileSync(join(__dirname, '../appointments/new/PayFlow.tsx'), 'utf8');
const store = readFileSync(join(__dirname, '../lib/room-store.ts'), 'utf8');
const sheet = readFileSync(join(__dirname, 'OfflineTableSheet.tsx'), 'utf8');

describe('Jira GRW-807 review', () => {
  it('#2 — a table round sends the time of its first try with the try’s key, so a retry after a lost answer is the same round', () => {
    expect(flow).toContain('takenAt: takenAtOf(attemptKey),');
    expect(flow).not.toMatch(/actionId: attemptKey,\s*takenAt: new Date\(\)/);
  });

  it('S6 — a kept table change is signed by who took it, with their key on this till, and the sheet and the order screen give the business', () => {
    expect(store).toContain('takenBySignature: signature');
    expect(sheet).toContain('keepTableAction(branch, table.id, action, userId, tenantId)');
    // Jira GRW-808 review #4 — the round's slips "not told yet" come after the business.
    expect(flow).toMatch(/session\?\.userId \?\? null,\s*session\?\.tenantId \?\? null,\s*cut \? \(ids\) => pendingSlips\([^\n]*\n\s*\);/);
  });

  it('blind QA — a dish taken off with no internet is given a reason by the same chips as online, kept in words', () => {
    expect(sheet).toContain("const OFF_REASONS = ['changed_mind', 'wrong_dish', 'too_late', 'not_good', 'other'] as const;");
    expect(sheet).toContain("reason: k === 'other' ? '' : tables(`offReasons.${k}`)");
  });

  it('blind QA — a table’s refusal ("the bill has moved…") is cleared when another table is opened; only a table refusal', () => {
    expect(flow).toContain("tableRefusedAt.current = atTable && e instanceof ApiError && (e.code === 'table_changed' || e.code === 'table_unavailable') ? atTable.id : null;");
    expect(flow).toMatch(/if \(tableRefusedAt\.current && tableRefusedAt\.current !== openTableId\) \{\s*tableRefusedAt\.current = null;\s*setError\(null\);/);
    expect(flow).toContain('}, [openTableId]);');
  });

  it('#3 — the order screen keeps a table round on the room keeper by the room’s own offline signal, as the takeover and sheet do', () => {
    expect(store).toContain("export const roomIsOffline = (branch: string): boolean => (typeof navigator !== 'undefined' && navigator.onLine === false) || rowOf(branch).offlineSince !== null;");
    expect(flow).toContain('if (pending && atTable && location && roomIsKept(location) && roomIsOffline(location)) {');
    expect(flow).not.toContain('knownOffline && roomIsKept(location)');
  });

  it('#8, R1, R3 — the room store merges per action in one transaction, keys rows by business and branch, and keeps what waits at sign-out', () => {
    expect(store).toContain('merged = mergeRoom(row, (get.result as RoomRow | undefined) ?? null, knownOf(row.key));');
    expect(store).toContain("const keyOf = (branch: string): string => roomKey(who?.tenantId, branch) ?? `|${branch}`;");
    expect(store).toContain('beforeSignOut.add(forgetRoomOnSignOut);');
    expect(store).toContain('if (!staysAfterSignOut(r, mine.tenantId)) store.delete(r.key);');
    expect(flow).toContain('useRoom(tablesHere && location ? location : null, { mayRun: !waiter, tenantId: session?.tenantId, userId: session?.userId, name: session?.name })');
    // Re-review check — no await inside a transaction: each step is in the callback of the one before.
    const readRow = store.slice(store.indexOf('async function readRow('), store.indexOf('/** Review #8 — read, merged per action'));
    expect(readRow).not.toMatch(/await (asked|new Promise)/);
    expect(readRow.indexOf('const first = old.get(branch);')).toBeGreaterThan(readRow.indexOf('all.onsuccess = () => {'));
  });

  it('N1, N3, N2 — a change is signed over itself; a stopped table sends its dishes and money; the copy names the till only while nothing waits', () => {
    expect(store).toContain('await signTextFor(tenantId, takenBy, await tableChangeText({ tenantId, branch, body: made, takenBy }))');
    expect(store).not.toContain('totalMinor: 0, content: {}');
    expect(store).toContain('const { totalMinor, bill } = stoppedTableBill(tableId, rest);');
    expect(store).toContain("api.tableOpenBills(branch, now.queue.some((q) => q.state === 'waiting') ? null : deviceKey())");
  });

  it('S10, R1 — every row the store holds in memory is under its business|branch key, never the bare branch', () => {
    expect(store).not.toMatch(/rows\.set\(branch,/);
  });
});
