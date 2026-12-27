'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useDialog } from '../../shared/a11y/useDialog';
import { IconBarcode } from './icons';

/**
 * Owner, 2026-11-30 — "can mobile camera also work?" → option C: a phone's camera reads a barcode on Stock, in a
 * product's barcode box and at the till.
 *
 * Two readers, one result. Chrome on Android (and a Mac) has one built in (`BarcodeDetector`): no download at all.
 * Where there is none — Safari on an iPhone — ZXing is fetched the first time Scan is tapped, never with the page, so
 * nobody pays for it who does not scan. Either way the code comes back as the same string a USB scanner would type.
 *
 * The camera needs a secure page (https, or localhost) and the site's Permissions-Policy to allow it (`camera=(self)`,
 * next.config.ts). Where either is missing the button is not drawn, rather than drawn and refused.
 */

/** The codes a shop meets: retail EAN/UPC, the code-128 and code-39 of warehouse labels, ITF on cartons, and QR. */
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'] as const;

type Detected = { rawValue: string };
type NativeDetector = { detect: (source: HTMLVideoElement) => Promise<Detected[]> };
type NativeDetectorClass = {
  new (opts: { formats: string[] }): NativeDetector;
  getSupportedFormats?: () => Promise<string[]>;
};

/** True where a camera can be asked for at all: a secure page with a camera API. Checked after mount (no window on the server). */
export function cameraScanPossible(): boolean {
  if (typeof window === 'undefined' || !window.isSecureContext) return false;
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

/** Which reader this browser gets: its own, or ZXing. */
export function nativeDetector(): NativeDetectorClass | null {
  if (typeof window === 'undefined') return null;
  const D = (window as unknown as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  return typeof D === 'function' ? D : null;
}

/** What went wrong with the camera, in the words the sheet shows. */
export type CameraProblem = 'insecure' | 'denied' | 'none' | 'busy' | 'failed';
export function cameraProblem(err: unknown): Exclude<CameraProblem, 'insecure'> {
  const name = (err as { name?: string } | null)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'none';
  if (name === 'NotReadableError' || name === 'AbortError') return 'busy';
  return 'failed';
}

/**
 * Owner, 2026-12-27 — "when I scan a barcode the product goes on and the scanner closes; to scan many I open it again
 * each time". At the till the sheet stays open until Done. The camera sees one barcode several times a second, so the
 * same code counts once until it has been out of sight this long: a second piece is shown again after a moment.
 */
export const SAME_CODE_GAP_MS = 1200;
export type LastScan = { code: string; at: number } | null;
/** True when `code` is the one just seen, still in front of the camera: not a new piece. */
export function isRepeatScan(last: LastScan, code: string, now: number, gap = SAME_CODE_GAP_MS): boolean {
  return last !== null && last.code === code && now - last.at < gap;
}

const BACK_CAMERA: MediaStreamConstraints = { audio: false, video: { facingMode: { ideal: 'environment' } } };

function ScanSheet({
  onScan,
  onClose,
  keepOpen = false,
  status = null,
}: {
  onScan: (code: string) => void;
  onClose: () => void;
  keepOpen?: boolean;
  /** keepOpen: what the last scan did ("Banarasi Silk Suit ×2 · Bill ₹9,998"), since the bill is behind the camera. */
  status?: string | null;
}) {
  const t = useTranslations('scan');
  const video = useRef<HTMLVideoElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const [ready, setReady] = useState(false);
  useDialog(dialog, { onClose });
  // The page behind may re-render while the camera runs: the latest handler is read when a code arrives, so the camera
  // is started once per opening, not again each time.
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let zxingStop: (() => void) | null = null;
    let last: LastScan = null;
    const done = (raw: string) => {
      if (stopped) return;
      const code = raw.trim();
      if (!keepOpen) {
        stopped = true;
        navigator.vibrate?.(40);
        onScanRef.current(code);
        return;
      }
      if (!code) return;
      const now = performance.now();
      const again = isRepeatScan(last, code, now);
      last = { code, at: now };
      if (again) return;
      navigator.vibrate?.(40);
      onScanRef.current(code);
    };
    const start = async () => {
      const el = video.current;
      if (!el) return;
      // Owner, 2026-11-30 — on a plain http address (a laptop's LAN address, say) the phone will not open a camera at
      // all; the sheet says so and points to the scanner that does work, rather than the button hiding.
      if (!cameraScanPossible()) {
        setProblem(window.isSecureContext ? 'none' : 'insecure');
        return;
      }
      const Native = nativeDetector();
      try {
        if (Native) {
          const supported = (await Native.getSupportedFormats?.()) ?? [...FORMATS];
          const formats = FORMATS.filter((f) => supported.includes(f));
          const detector = new Native({ formats: formats.length > 0 ? formats : [...FORMATS] });
          stream = await navigator.mediaDevices.getUserMedia(BACK_CAMERA);
          if (stopped) return;
          el.srcObject = stream;
          await el.play();
          setReady(true);
          const look = async () => {
            if (stopped) return;
            try {
              const found = el.readyState >= 2 ? await detector.detect(el) : [];
              const code = found.find((f) => f.rawValue.trim())?.rawValue;
              if (code) done(code);
              if (stopped) return;
            } catch {
              // A frame the reader could not read: try the next one.
            }
            timer = setTimeout(() => void look(), 180);
          };
          void look();
        } else {
          // Safari and the rest: ZXing, fetched now and not before.
          const { BrowserMultiFormatReader } = await import('@zxing/browser');
          if (stopped) return;
          const reader = new BrowserMultiFormatReader();
          const controls = await reader.decodeFromConstraints(BACK_CAMERA, el, (result) => {
            if (result) done(result.getText());
          });
          zxingStop = () => controls.stop();
          if (stopped) return zxingStop();
          setReady(true);
        }
      } catch (err) {
        if (!stopped) setProblem(cameraProblem(err));
      }
    };
    void start();
    return () => {
      stopped = true;
      clearTimeout(timer);
      zxingStop?.();
      stream?.getTracks().forEach((track) => track.stop());
    };
    // keepOpen is fixed for one opening: the camera is started once, not again for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="modal-backdrop scan-backdrop" onClick={onClose}>
      <div className="modal scan-sheet" role="dialog" aria-modal="true" aria-label={t('title')} ref={dialog} onClick={(e) => e.stopPropagation()}>
        <h3>{t('title')}</h3>
        <div className="scan-view">
          {/* muted + playsInline: iPhones only play a camera inline, and never with sound. */}
          <video ref={video} className="scan-video" muted playsInline aria-hidden="true" />
          {ready && !problem ? <span className="scan-frame" aria-hidden="true" /> : null}
          {!ready && !problem ? (
            <p className="scan-msg" role="status">
              {t('starting')}
            </p>
          ) : null}
          {problem ? (
            <p className="scan-msg scan-msg-error" role="alert">
              {t(`problem.${problem}`)}
            </p>
          ) : null}
        </div>
        {keepOpen && !problem ? (
          <p className="scan-status" role="status" aria-live="polite">
            {status ?? ''}
          </p>
        ) : null}
        {problem ? null : <p className="scan-hint">{t(keepOpen ? 'hintMany' : 'hint')}</p>}
        <div className="modal-actions">
          {keepOpen && !problem ? (
            <button type="button" className="btn btn-primary" onClick={onClose}>
              {t('done')}
            </button>
          ) : (
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {t('cancel')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The Scan button and its sheet. `onScan` gets the code once and the sheet closes — or, with `keepOpen` (the till),
 * every new code until Done, with `status` shown in the sheet and `onOpen` called each time it opens. Always drawn once the page is in a
 * browser (owner, 2026-11-30: on a phone it looked as if there were no scanner): where no camera can be opened, the
 * sheet says why. `label` shows a word beside the mark (the product sheet), else the mark alone with the word for a reader.
 */
export function ScanBarcodeButton({
  onScan,
  className,
  label,
  keepOpen = false,
  status = null,
  onOpen,
  closeN = 0,
}: {
  /** keepOpen: return 'close' to close the sheet after this code (review 2026-12-27: a size sheet has to be seen). */
  onScan: (code: string) => 'close' | undefined | void;
  className?: string;
  label?: string;
  keepOpen?: boolean;
  status?: string | null;
  onOpen?: () => void;
  /** keepOpen: a change closes the sheet from outside (review 2026-12-27: a queued scan opened a size sheet). */
  closeN?: number;
}) {
  const t = useTranslations('scan');
  const [possible, setPossible] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (closeN > 0) setOpen(false);
  }, [closeN]);
  useEffect(() => setPossible(typeof window !== 'undefined'), []);
  if (!possible) return null;
  return (
    <>
      <button
        type="button"
        className={`scan-btn ${className ?? ''}`}
        aria-label={label ? undefined : t('button')}
        title={t('button')}
        onClick={() => {
          onOpen?.();
          setOpen(true);
        }}
      >
        <IconBarcode />
        {label ? <span>{label}</span> : null}
      </button>
      {open ? (
        <ScanSheet
          keepOpen={keepOpen}
          status={status}
          onClose={() => setOpen(false)}
          onScan={(code) => {
            if (!keepOpen) setOpen(false);
            if (code && onScan(code) === 'close') setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
