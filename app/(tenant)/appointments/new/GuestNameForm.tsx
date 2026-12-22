'use client';

import { useTranslations } from 'next-intl';
import { autoFocusField } from '../../../shared/a11y/soft-keyboard';

/**
 * Owner, 2026-12-12 (loophole L4) — put a guest's name right on the till, in place of their chip.
 *
 * A guest picked from the phone book is saved under the phone's own name for them ("Bhavna Didi", "Sharma Plumber"),
 * and that name then goes on Guests, Reports and the bill. The pick stays one tap; this is the one tap after it.
 *
 * Its own file on purpose: the till screens hold no text field (pay-flow.test.ts, "the keyboard never comes up by
 * itself"). This box is drawn only after a tap on the pencil — the person asked for the keyboard.
 */
export function GuestNameForm({
  value,
  busy,
  failed,
  onChange,
  onSave,
  onCancel,
}: {
  value: string;
  busy: boolean;
  failed: boolean;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations('payFlow');
  return (
    <form
      className="pf-who-name"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <label className="pf-who-name-label" htmlFor="pf-who-name-input">
        {t('nameLabel')}
      </label>
      <input
        id="pf-who-name-input"
        className="pf-who-name-input"
        value={value}
        maxLength={80}
        // Drawn by a tap on Edit name. Focused where a keyboard is already attached; on a phone the box waits for a
        // tap, as every field in the dashboard does (keyboard-waits-to-be-asked.test.ts).
        autoFocus={autoFocusField()}
        autoComplete="off"
        // i18n-ok: an HTML keyword for the keyboard's Enter key, not words a person reads
        enterKeyHint="done"
        aria-invalid={failed || undefined}
        aria-describedby={failed ? 'pf-who-name-error' : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="pf-who-name-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
          {t('cancelName')}
        </button>
        <button type="submit" className="btn" disabled={busy || !value.trim()} aria-busy={busy}>
          {t('saveName')}
        </button>
      </div>
      {failed ? (
        <p id="pf-who-name-error" className="pf-miss" role="alert">
          {t('nameNotSaved')}
        </p>
      ) : null}
    </form>
  );
}
