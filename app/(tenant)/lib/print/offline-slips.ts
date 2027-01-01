import type { TillKitchenCopy } from '../tills';
import type { KotData, KotKind } from './ticket';

/**
 * Jira GRW-808 — the kitchen slips a till prints with no internet: one per station, as the server would make them (FR-1), each with its own
 * number for the day ("A-K12", FR-2), the dish with its size, add-ons, note and quantity, large.
 *
 * Which station a dish goes to is read from the till's copy (`TillKitchenCopy`): its category's station, or the default Kitchen. No copy of
 * the kitchen, or no stations: one slip with no station on it. The server files the slips by its own stations at sync; the till only says
 * which lines each slip carried, when it printed, or that the kitchen did not get it (`SlipSent`).
 *
 * No guest's name or phone is on a slip (Safety): nothing here reads one.
 */

/** A dish line of the bill, as the till has it. `ref`: its place on a counter bill (0, 1 …) or its own id on a table's round. */
export interface SlipLine {
  ref: number | string;
  categoryId: string | null;
  name: string;
  size?: string | null;
  addons?: string[];
  note?: string | null;
  qty: number;
}

export interface OfflineSlip {
  /** Null: a branch with no stations (one slip). `id` null: the default Kitchen. */
  station: { id: string | null; name: string } | null;
  lines: SlipLine[];
}

/** What the till tells the server of each slip at sync (`offline.slips`). */
export interface SlipSent {
  station: string | null;
  lineIds: Array<number | string>;
  printedAt: string | null;
  number: string | null;
  /**
   * `no`: the cashier said the kitchen did not get it. `unknown` (review #4): not told yet — the slip is printing. Sent so only when the wait
   * for it ran out (`SLIP_HOLD_MS`): the server then says "check with the counter", never "not printed".
   */
  said?: 'no' | 'unknown' | null;
  /** Security review S7 — the login signed in on this till when the cashier answered No. */
  saidBy?: string | null;
  /** Live security review SEC-3 — their key's signature of that answer (`notGotText`): another login may send the bill later. */
  saidBySignature?: string;
}

/**
 * SEC-3 — what the till signs for a "No", with the key of who answered: this bill's (or round's) slip and its dishes, under a label of its
 * own. The API's `notGotText` (`offline-seller.ts`) checks the same text.
 */
export const notGotText = (at: { tenantId: string; branch: string; deviceKey: string; ref: string; saidBy: string; station: string | null; lineIds: ReadonlyArray<number | string> }): string =>
  ['growza.notgot.v1', at.tenantId, at.branch, at.deviceKey, at.ref, at.saidBy, at.station ?? '', at.lineIds.join(',')].map((x) => x.toLowerCase()).join('\n');

export const DEFAULT_STATION_NAME = 'Kitchen';

/** FR-1 — the lines cut into one slip per station, in the owner's order of stations (the default Kitchen first, as on the server). */
export function offlineSlips(lines: readonly SlipLine[], kitchen: TillKitchenCopy | null | undefined): OfflineSlip[] {
  const dishes = lines.filter((l) => l.qty > 0);
  if (dishes.length === 0) return [];
  if (!kitchen || kitchen.stations.length === 0) return [{ station: null, lines: [...dishes] }];
  const rank = new Map(kitchen.stations.map((s) => [s.id, s.sortOrder]));
  const named = new Map(kitchen.stations.map((s) => [s.id, s.name]));
  const out: Array<OfflineSlip & { rank: number }> = [];
  for (const l of dishes) {
    const id = (l.categoryId && kitchen.categoryStation[l.categoryId]) || null;
    const station = id && named.has(id) ? { id, name: named.get(id)! } : { id: null, name: DEFAULT_STATION_NAME };
    const at = out.find((s) => s.station!.id === station.id);
    if (at) at.lines.push(l);
    else out.push({ station, lines: [l], rank: station.id ? (rank.get(station.id) ?? 0) : -1 });
  }
  return out.sort((a, b) => a.rank - b.rank).map(({ station, lines: ls }) => ({ station, lines: ls }));
}

/** The dish as the slip says it: "Pizza (Large)", so two sizes of one dish are never one line (FR-2). */
export const dishWords = (l: Pick<SlipLine, 'name' | 'size'>): string => {
  const size = l.size?.trim();
  return size && !l.name.includes(`(${size})`) ? `${l.name} (${size})` : l.name;
};

const NUMBER_KEY = 'growza.kitchenSlip';

/**
 * FR-2 — the till's next slip number for the day at this branch: "A-K1", "A-K2" …, counted on this device for its letter. Never throws: a
 * device that cannot keep the count still prints, numbered from the time so that two slips of a day do not share a number.
 */
export function nextSlipNumber(letter: string, branch: string, day: string, store: Pick<Storage, 'getItem' | 'setItem'> | null = globalThis.localStorage ?? null): string {
  const key = `${NUMBER_KEY}.${branch}.${day}.${letter}`;
  try {
    const n = Number(store?.getItem(key) ?? 0);
    const next = (Number.isInteger(n) && n > 0 ? n : 0) + 1;
    store?.setItem(key, String(next));
    return `${letter}-K${next}`;
  } catch {
    return `${letter}-K${Math.floor(Date.now() / 1000) % 100_000}`;
  }
}

/** The slip as the printer draws it (`kotTicket`). `copy`: printed again (FR-10). */
export function offlineKot(
  slip: OfflineSlip,
  at: { number: string; kind?: KotKind; offlineToken: string | null; destination: string | null; when: string; takenBy?: string | null; copy?: boolean; branchName?: string | null },
): KotData {
  return {
    number: 0,
    kind: at.kind ?? 'new',
    tokenNo: null,
    offlineToken: at.offlineToken,
    destination: at.destination,
    takenBy: at.takenBy ?? null,
    station: slip.station?.name ?? null,
    when: at.when,
    items: slip.lines.map((l) => ({ name: dishWords(l), qty: l.qty, ...(l.addons?.length ? { options: l.addons } : {}), note: l.note?.trim() || null })),
    tillSlip: at.number,
    big: true,
    ...(at.copy ? { copy: true } : {}),
    ...(at.branchName ? { branchName: at.branchName } : {}),
  };
}

/** What the server is told of a slip: printed now, or the kitchen did not get it (FR-5). */
export function slipSent(slip: OfflineSlip, number: string | null, outcome: { printedAt: Date } | 'no' | 'unknown', saidBy: string | null = null): SlipSent {
  return {
    station: slip.station?.id ?? (slip.station ? 'kitchen' : null),
    lineIds: slip.lines.map((l) => l.ref),
    printedAt: typeof outcome === 'string' ? null : outcome.printedAt.toISOString(),
    number,
    ...(outcome === 'no' ? { said: 'no' as const, ...(saidBy ? { saidBy } : {}) } : outcome === 'unknown' ? { said: 'unknown' as const } : {}),
  };
}

/**
 * Jira GRW-808 (review #4) — how long a kept bill or round waits for its slips' outcome before it is sent anyway. The sync never goes ahead of
 * the printer: a bill sent before its slips were noted came up new on the kitchen's screen with a chime, and was cooked twice.
 */
export const SLIP_HOLD_MS = 60_000;

/** Review #4 — the slips of a bill or round before any is printed: every one "not told yet", kept with it from the moment it is kept. */
export const pendingSlips = (lines: readonly SlipLine[], kitchen: TillKitchenCopy | null | undefined): SlipSent[] =>
  offlineSlips(lines, kitchen).map((slip) => slipSent(slip, null, 'unknown'));

/** Review #4 — a slip is still printing (or its question is not answered): the bill or round waits to be sent. */
export const slipsPending = (slips: readonly SlipSent[] | null | undefined): boolean => Boolean(slips?.some((s) => s.said === 'unknown'));

/**
 * One kitchen slip the till prints with no internet. `told` is called once with what became of it: printed (and when), or the kitchen did not
 * get it. `printed`: it came out once before — the next print says COPY (FR-10).
 */
export interface OfflineSlipJob {
  kot: KotData;
  stationId: string | null;
  told: (outcome: { printedAt: Date } | 'no') => void;
  printed?: boolean;
}

/**
 * The print jobs of one bill or round: its slips numbered in turn, each telling `note` the slips' outcomes so far, to be kept with the bill or
 * round until it is sent (FR-4, FR-5).
 */
export function slipJobsOf(
  lines: readonly SlipLine[],
  kitchen: TillKitchenCopy | null | undefined,
  at: {
    letter: string; branch: string; day: string; when: string; destination: string | null; offlineToken: string | null; takenBy: string | null; saidBy?: string | null;
    /** Jira GRW-809 — `add`: dishes added to an order the kitchen already has. */
    kind?: KotKind;
    /** SEC-3 — signs a "No" with `saidBy`'s key on this till; null: no key of theirs here. */
    sign?: (slip: SlipSent) => Promise<string | null>;
  },
  note: (sent: SlipSent[]) => void,
  store?: Pick<Storage, 'getItem' | 'setItem'> | null,
): OfflineSlipJob[] {
  // Review #4 — every slip is said from the start, "not told yet" until its outcome: a slip left out would read as "not printed".
  const sent: SlipSent[] = [];
  return offlineSlips(lines, kitchen).map((slip, i) => {
    const number = nextSlipNumber(at.letter, at.branch, at.day, store);
    sent.push(slipSent(slip, number, 'unknown'));
    return {
      kot: { ...offlineKot(slip, { number, ...(at.kind ? { kind: at.kind } : {}), offlineToken: at.offlineToken ?? '', destination: at.destination, when: at.when, takenBy: at.takenBy }), offlineToken: at.offlineToken },
      stationId: slip.station?.id ?? null,
      told: (outcome) => {
        const said = slipSent(slip, number, outcome, at.saidBy ?? null);
        const tell = (signature: string | null) => {
          sent[i] = signature ? { ...said, saidBySignature: signature } : said;
          note([...sent]);
        };
        // Told only once signed: until then the slip is "not told yet", so the bill does not go without its signature.
        if (said.saidBy && at.sign) void at.sign(said).then(tell, () => tell(null));
        else tell(null);
      },
    };
  });
}
