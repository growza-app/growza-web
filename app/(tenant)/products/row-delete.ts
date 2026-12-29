/**
 * Owner, 2026-12-29 — the trash on a row of "Edit / Delete" asks before it deletes.
 *
 * It used to delete at one tap: no question, even with 50 on the shelf, and a delete cannot be brought back. This is the whole
 * flow as plain code, so it is tested without a browser (row-delete.test.ts): the screen only draws `state` and calls these three.
 *
 *  - `ask(product)`  — the tap on the trash. Opens the question; deletes nothing. A tap on another row moves the question there.
 *  - `cancel()`      — Cancel, and Escape. Closes the question; deletes nothing.
 *  - `confirm()`     — deletes the product being asked about, and only that one. A second tap while the first is on its way
 *                      sends nothing; so do `ask` and `cancel`. When the server says no, the question stays open with the
 *                      reason and `onDeleted` is not called, so nothing reports a delete that did not happen.
 *
 * QA, 29 Dec 2026 — when the server says no because somebody else already deleted it (`isGone`), there is nothing left to ask:
 * the question closes and `onGone` says so.
 *
 * QA judge, 29 Dec 2026 — when it says no because the count is not the one the question showed (`isChanged`), `lookAgain` reads the
 * product again and the question stays open on it, with the words to say; null: it is gone. Busy until then.
 */
export interface RowDeleteState<P> {
  /** The product the question is about; null when no question is open. */
  asking: P | null;
  busy: boolean;
  error: string | null;
}

export const ROW_DELETE_IDLE: RowDeleteState<never> = { asking: null, busy: false, error: null };

export function createRowDelete<P extends { id: string }>(opts: {
  remove: (id: string) => Promise<unknown>;
  onState: (state: RowDeleteState<P>) => void;
  onDeleted: (product: P) => void;
  isGone: (err: unknown) => boolean;
  onGone: (product: P) => void;
  isChanged: (err: unknown) => boolean;
  lookAgain: (product: P, err: unknown) => Promise<{ product: P; error: string } | null>;
  errorWords: (err: unknown) => string;
}): { ask: (product: P) => void; again: (product: P, error: string | null) => void; cancel: () => void; confirm: () => Promise<void> } {
  let state: RowDeleteState<P> = ROW_DELETE_IDLE;
  const set = (next: RowDeleteState<P>) => {
    state = next;
    opts.onState(next);
  };
  return {
    ask(product) {
      if (state.busy) return;
      set({ asking: product, busy: false, error: null });
    },
    // The list was read while the question is open: the same question, on the product as it is now.
    again(product, error) {
      if (state.busy || state.asking?.id !== product.id) return;
      set({ asking: product, busy: false, error });
    },
    cancel() {
      if (state.busy || state.asking === null) return;
      set(ROW_DELETE_IDLE);
    },
    async confirm() {
      const product = state.asking;
      if (product === null || state.busy) return;
      set({ asking: product, busy: true, error: null });
      try {
        await opts.remove(product.id);
      } catch (err) {
        const now = opts.isGone(err) ? null : opts.isChanged(err) ? await opts.lookAgain(product, err) : { product, error: opts.errorWords(err) };
        if (now === null) {
          set(ROW_DELETE_IDLE);
          opts.onGone(product);
          return;
        }
        set({ asking: now.product, busy: false, error: now.error });
        return;
      }
      set(ROW_DELETE_IDLE);
      opts.onDeleted(product);
    },
  };
}

/**
 * Re-review, 29 Dec 2026 — the product the open question is about, as the list has it NOW (a cost saved since the tap is in its
 * shelf line); the copy it was asked with when the list no longer holds it; null when no question is open.
 */
export function askedNow<P extends { id: string }>(asking: P | null, rows: readonly P[]): P | null {
  return asking === null ? null : (rows.find((p) => p.id === asking.id) ?? asking);
}

/**
 * Re-review, 29 Dec 2026 — a save's answers put into the rows as they are NOW. The save used the list it started with, so a
 * product deleted while it was on its way came back on the screen; a saved row that is no longer in the list stays gone.
 */
export function withSaved<P extends { id: string }>(rows: readonly P[], saved: ReadonlyMap<string, P>): P[] {
  return rows.map((p) => saved.get(p.id) ?? p);
}
