/**
 * Retail QA, 29 Dec 2026 — the customers file, in the business's own words.
 *
 * A shop's owner pressed Export on Customers and got `clients.csv` with a "Last booking" and a "Last service" column: a
 * salon's words, in a shop that takes orders and has no services. The date in that column is the shop's last ORDER (its last
 * bill), so it says so; and a bill carries no service name, so the column that was always empty is left out — as the screen
 * itself leaves "Last booking" out for a business with no diary (Jira GRW-610).
 *
 * Every other business keeps the file it had, byte for byte.
 */
export interface CustomersFile {
  /** What the browser saves it as. */
  fileName: string;
  /** The heading over the date the person last booked or ordered. */
  lastDate: string;
  /** The heading over what they last had, or null where there is no such column. */
  lastService: string | null;
}

export function customersFile(shop: boolean): CustomersFile {
  return shop ? { fileName: 'customers.csv', lastDate: 'Last order', lastService: null } : { fileName: 'clients.csv', lastDate: 'Last booking', lastService: 'Last service' };
}

/** One line of the file — the heading row, or a person — with the "last service" cell kept only where the file has that column. */
export function customersFileLine(file: CustomersFile, cells: { name: string; phone: string; lastDate: string; lastService: string; visits: string; spent: string; lastSeen: string }): string[] {
  return [cells.name, cells.phone, cells.lastDate, ...(file.lastService === null ? [] : [cells.lastService]), cells.visits, cells.spent, cells.lastSeen];
}

/** The API's own sentence for a refused file (`NO_EXPORT`, customers.controller.ts). */
export const NO_EXPORT_WORDS = 'Your role cannot download this list. Ask the owner.';

/**
 * Code review, 29 Dec 2026 — what a refused export says. A member who holds a role is refused by the route itself, with the
 * sentence (already in the page's language on `message`). A receptionist or a stylist with no role is stopped earlier by the API's
 * route list, with a bare `forbidden` and no sentence: on this route that means the same thing, so the same sentence is said, not
 * "You don't have access". `say` puts it in the page's language. Null when the failure is not a refusal.
 */
export function exportRefusal(error: { status: number; message: string; body?: unknown }, say: (sentence: string) => string): string | null {
  if (error.status !== 403) return null;
  const detail = (error.body as { detail?: unknown } | null | undefined)?.detail;
  return typeof detail === 'string' && detail ? error.message : say(NO_EXPORT_WORDS);
}

/**
 * Code review, 29 Dec 2026 — every row of the list, read a page at a time, or null when the list would not hold still.
 *
 * The pages are read one after another, and a customer added, renamed or seen at the till between two of them moves the rows:
 * someone can slide from a page not yet read onto one already read, and the file was saved without them and without a word. The
 * count the API sends with every page says how many there should be. When the rows read are not that many, everything is read
 * once more; when they still are not, there is no file: a short one would be taken for the whole list.
 *
 * Re-review, the same day — the count alone can be fooled: one customer added and one slid out of reach leave the number right
 * and the file wrong. So a read is also thrown away the moment the list is seen to move: the count changes between two pages,
 * or a page hands back someone an earlier page already did.
 */
export async function everyRow<T extends { id: string }>(readPage: (offset: number) => Promise<{ rows: T[]; total: number }>): Promise<T[] | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    // By id: a row that moved onto a later page is read twice. That alone says the list moved.
    const everyone = new Map<string, T>();
    let total: number | null = null;
    let moved = false;
    for (let offset = 0; !moved; ) {
      const part = await readPage(offset);
      if (total !== null && part.total !== total) moved = true;
      total = part.total;
      for (const row of part.rows) {
        if (everyone.has(row.id)) moved = true;
        everyone.set(row.id, row);
      }
      offset += part.rows.length;
      if (part.rows.length === 0 || offset >= part.total) break;
    }
    if (!moved && everyone.size === total) return [...everyone.values()];
  }
  return null;
}
