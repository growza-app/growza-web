/**
 * Retail QA, 25 Dec 2026 — a scan that lands says so, the way a shop's POS does: a short beep, and the product flying
 * onto the bill. Until now a good scan was silent (only a refused one buzzed), so the counter looked up after every
 * beep-less scan to see whether it went on.
 *
 * Drawn, not loaded: the tones are oscillators (like `chime` in pay-feedback) and the flight is the Web Animations API,
 * so there is no sound file and no library. Both follow the till's own sound switch; with the phone's reduce-motion
 * setting on, nothing flies and the bill's total only changes colour for a moment.
 */

/**
 * The two tones: a scanner's beep when a scan goes on, a low double tone when it cannot.
 *
 * Owner, 2026-12-27 — "the scan sound is not the real one". It was a soft 1.5 kHz sine that faded out: a chime. A
 * counter scanner beeps with a piezo — a square wave near 2.7 kHz, held flat for about 90 ms and cut off, not faded.
 * The square is filtered down a little so a phone speaker does not make it shrill.
 */
export const TONES = {
  ok: [{ hz: 2730, start: 0, len: 0.09, type: 'square' }],
  bad: [
    { hz: 196, start: 0, len: 0.11, type: 'triangle' },
    { hz: 196, start: 0.16, len: 0.11, type: 'triangle' },
  ],
} as const satisfies Record<string, ReadonlyArray<{ hz: number; start: number; len: number; type: OscillatorType }>>;

/** Which tone a scan earns: low for anything refused, the beep for a line that went on, nothing when a sheet opened. */
export const toneFor = (refused: boolean, landed: boolean): keyof typeof TONES | null => (refused ? 'bad' : landed ? 'ok' : null);

let shared: AudioContext | null = null;
function audio(): AudioContext | null {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    // One context for the whole visit: a till scans hundreds of times a day, and a context per beep runs out.
    shared ??= new Ctx();
    if (shared.state === 'suspended') shared.resume().catch(() => undefined);
    return shared;
  } catch {
    return null;
  }
}

/**
 * Wakes the sound on the first tap or key on the till. A phone lets a page make sound only after a touch, and a camera
 * scan arrives from a video frame, not a touch: without this its beeps would queue on a stopped clock and all play
 * together at the next tap. Returns the clean-up.
 */
export function wakeScanSound(): () => void {
  const wake = () => void audio();
  const opts = { capture: true, passive: true } as const;
  window.addEventListener('pointerdown', wake, opts);
  window.addEventListener('keydown', wake, opts);
  return () => {
    window.removeEventListener('pointerdown', wake, opts);
    window.removeEventListener('keydown', wake, opts);
  };
}

/** A square wave is loud for its gain: this is about as loud as the old sine at 0.22. */
const SCANNER_GAIN = 0.09;

/** Plays a scan tone. Silent where the browser has no audio, or while it still waits for a first touch. */
export function scanTone(kind: keyof typeof TONES) {
  const ctx = audio();
  // Only on a running clock: a beep scheduled on a stopped one plays late, with all the others, once it starts.
  if (!ctx || ctx.state !== 'running') return;
  try {
    const at = ctx.currentTime + 0.01;
    for (const { hz, start, len, type } of TONES[kind]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = hz;
      if (kind === 'ok') {
        // The scanner's beep: on in 3 ms, held flat, off in 8 ms — a hard-edged beep, the way a piezo sounds.
        gain.gain.setValueAtTime(0, at + start);
        gain.gain.linearRampToValueAtTime(SCANNER_GAIN, at + start + 0.003);
        gain.gain.setValueAtTime(SCANNER_GAIN, at + start + len - 0.008);
        gain.gain.linearRampToValueAtTime(0, at + start + len);
        const soften = ctx.createBiquadFilter();
        soften.type = 'lowpass';
        soften.frequency.value = 5200;
        osc.connect(soften).connect(gain).connect(ctx.destination);
      } else {
        // A quick rise and an exponential fall: a click-free buzz, not a square edge.
        gain.gain.setValueAtTime(0.0001, at + start);
        gain.gain.exponentialRampToValueAtTime(0.3, at + start + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + start + len);
        osc.connect(gain).connect(ctx.destination);
      }
      osc.start(at + start);
      osc.stop(at + start + len + 0.02);
    }
  } catch {
    /* a browser that refuses: the bill still shows the line */
  }
}

/** The first visible element of these, or null: the till draws its total twice (the desk's side bill, the phone's strip). */
export function visibleTarget(selectors: readonly string[]): HTMLElement | null {
  for (const sel of selectors) {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden') return el;
    }
  }
  return null;
}

/** The first letter of a name, for a product with no photo. */
export const initialOf = (name: string): string => (Array.from(name.trim())[0] ?? '?').toLocaleUpperCase();

export const reducedMotion = (): boolean => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

/**
 * How long one flight takes. Short on purpose: a desk scans dozens of items in a row, so the card has to be gone before
 * the next one is picked up. The owner asked for the effect (25 Dec 2026); CLAUDE.md wants motion brief on frequent actions.
 */
export const FLIGHT_MS = 560;

/** At most this many cards in the air: a scanner fires fast, and a pile of cards is noise. */
export const MAX_IN_FLIGHT = 3;
const inFlight: HTMLElement[] = [];
/** Cards still on the page, for the tests. */
export const cardsInFlight = (): number => inFlight.length;

/**
 * A small card — photo or initial, the name, "+1" — rises in the middle of the screen, then arcs into the bill's total
 * and is gone; the total gives a little bump as it lands. With reduce-motion on, only the total's colour changes.
 */
export function flyToBill(item: { name: string; imageUrl: string | null; plus: string }, targets: readonly string[]) {
  const target = visibleTarget(targets);
  const still = reducedMotion();
  const bump = () =>
    target?.animate(
      still
        ? [{}, { color: 'var(--accent-deep)' }, {}]
        : [{ transform: 'scale(1)' }, { transform: 'scale(1.14)', color: 'var(--accent-deep)' }, { transform: 'scale(1)' }],
      { duration: 320, easing: 'cubic-bezier(.3,1.4,.5,1)' },
    );
  if (still || typeof document.body.animate !== 'function') {
    bump();
    return;
  }
  const card = document.createElement('div');
  card.className = 'scan-fly';
  card.setAttribute('aria-hidden', 'true');
  const thumb = document.createElement(item.imageUrl ? 'img' : 'span');
  thumb.className = 'scan-fly-thumb';
  if (item.imageUrl) (thumb as HTMLImageElement).src = item.imageUrl;
  else thumb.textContent = initialOf(item.name);
  const name = document.createElement('span');
  name.className = 'scan-fly-name';
  name.textContent = item.name;
  const plus = document.createElement('span');
  plus.className = 'scan-fly-plus';
  plus.textContent = item.plus;
  card.append(thumb, name, plus);
  document.body.appendChild(card);
  inFlight.push(card);
  while (inFlight.length > MAX_IN_FLIGHT) inFlight.shift()?.remove();

  const start = card.getBoundingClientRect();
  const to = target?.getBoundingClientRect();
  // From its place in the middle to the centre of the total, shrinking into it.
  const dx = to ? to.left + to.width / 2 - (start.left + start.width / 2) : 0;
  const dy = to ? to.top + to.height / 2 - (start.top + start.height / 2) : -start.top;
  const flight = card.animate(
    [
      { transform: 'translate(-50%, 12px) scale(.86)', opacity: 0, offset: 0 },
      { transform: 'translate(-50%, 0) scale(1)', opacity: 1, offset: 0.22, easing: 'cubic-bezier(.2,.8,.2,1)' },
      { transform: 'translate(-50%, 0) scale(1)', opacity: 1, offset: 0.42, easing: 'cubic-bezier(.45,0,.8,.5)' },
      // A gentle arc, not a straight slide: it lifts a little before it drops into the total, the way a thrown thing does.
      // Up to the total (desk, top right) it arcs over; down to it (phone, bottom) the lift is the 24px alone.
      { transform: `translate(calc(-50% + ${dx * 0.45}px), ${Math.min(dy * 0.3, 0) - 24}px) scale(.62)`, opacity: 1, offset: 0.72, easing: 'cubic-bezier(.4,0,1,1)' },
      // Solid until it is almost there, so the eye follows it all the way into the total; it fades only as it lands.
      { transform: `translate(calc(-50% + ${dx * 0.9}px), ${dy * 0.9}px) scale(.28)`, opacity: 1, offset: 0.92 },
      { transform: `translate(calc(-50% + ${dx}px), ${dy}px) scale(.16)`, opacity: 0, offset: 1 },
    ],
    { duration: FLIGHT_MS, fill: 'forwards' },
  );
  const done = () => {
    card.remove();
    const at = inFlight.indexOf(card);
    if (at >= 0) inFlight.splice(at, 1);
  };
  flight.onfinish = () => {
    done();
    bump();
  };
  flight.oncancel = done;
}
