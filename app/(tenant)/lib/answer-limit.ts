/** QA 2026-12-29 — how long a till waits for the answer to a sale, a table's order or a payment. */
export const ANSWER_LIMIT_MS = 30_000;

/** The wait ran out. Not an `ApiError`: the server said nothing, so nobody knows whether it was saved (`noAnswer`). */
export class AnswerTooLateError extends Error {
  constructor() {
    super('No answer in time');
    this.name = 'AnswerTooLateError';
  }
}

/** Runs a request and stops waiting at the limit. The request is given up with it, so a late answer reaches nobody. */
export async function withinAnswerLimit<T>(request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const giveUp = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new AnswerTooLateError());
      giveUp.abort();
    }, ANSWER_LIMIT_MS);
  });
  try {
    return await Promise.race([request(giveUp.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}
