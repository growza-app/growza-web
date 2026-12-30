/**
 * Jira GRW-800 (FR-1) — the service worker is asked to keep the till's empty page, whole, for this version of the app (`public/sw.js`). It
 * holds nothing of anybody.
 *
 * It is asked again until it says that it has the page: a worker from before this story does not know the question, and one whose
 * download was cut has nothing. A till may stay open all day, and would find out with the internet gone.
 */
/** 1.3 MB on a slow line. An answer after that is not needed: the next one says it at once. */
const ANSWER_MS = 90_000;

let kept = false;
let asking: Promise<boolean> | null = null;

/** Called at every look of the till. Asks nothing once the page is kept, or while an answer is awaited. */
export function keepShell(): void {
  if (kept || asking) return;
  const mine = ask().catch(() => false);
  asking = mine;
  void mine.then((has) => {
    if (asking !== mine) return;
    kept = has;
    asking = null;
  });
}
/** Another worker answers from now on. */
export function askAgain(): void {
  kept = false;
  asking = null;
}

async function ask(): Promise<boolean> {
  const worker = (await navigator.serviceWorker?.ready)?.active;
  if (!worker) return false;
  const { port1, port2 } = new MessageChannel();
  try {
    return await new Promise<boolean>((resolve) => {
      port1.onmessage = (e: MessageEvent<{ kept?: unknown }>) => resolve(e.data?.kept === true);
      setTimeout(() => resolve(false), ANSWER_MS);
      worker.postMessage({ tillShell: process.env.APP_VERSION ?? 'dev' }, [port2]);
    });
  } finally {
    port1.close();
  }
}
