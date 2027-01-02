import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { cookedFor, useCancelCooked } from './cancel-cooked';

/** Jira GRW-809 (QA 2) — one order's cooked question never opens on the next order's cancel dialog. */
type Dialog = ReturnType<typeof useCancelCooked>;
type Step = (dialog: Dialog, open: (orderId: string | undefined) => void) => void;

/** Runs the hook the POS uses, one step a render, and returns what each render showed. */
function play(steps: Step[]) {
  const seen: Array<{ open: string | undefined; ask: boolean; answer: boolean | undefined }> = [];
  function Pos() {
    const [open, setOpen] = useState<string | undefined>(undefined);
    const [at, setAt] = useState(0);
    const dialog = useCancelCooked(open);
    seen[at] = { open, ask: dialog.ask, answer: dialog.answer };
    if (at < steps.length) {
      steps[at]!(dialog, setOpen);
      setAt(at + 1);
    }
    return null;
  }
  renderToStaticMarkup(createElement(Pos));
  return seen;
}

const opens = (id: string): Step => (_, open) => open(id);
const closes: Step = (_, open) => open(undefined);
const raised: Step = (dialog) => dialog.raise('three');
const yes: Step = (dialog) => dialog.say('three', true);

describe('the pickup cancel dialog’s cooked question', () => {
  it('is asked, and answered, for the order it was raised on only', () => {
    expect(cookedFor({ orderId: 'three', answer: true }, 'three')).toEqual({ ask: true, answer: true });
    expect(cookedFor({ orderId: 'three', answer: true }, 'four')).toEqual({ ask: false, answer: undefined });
    expect(cookedFor(null, 'four')).toEqual({ ask: false, answer: undefined });
  });

  it('answered on #03 and closed, #04 opens with no question and no answer', () => {
    const seen = play([opens('three'), raised, yes, closes, opens('four')]);
    expect(seen[3]).toEqual({ open: 'three', ask: true, answer: true });
    expect(seen.at(-1)).toEqual({ open: 'four', ask: false, answer: undefined });
  });

  it('a closed dialog forgets: #03 opened again is not answered already', () => {
    expect(play([opens('three'), raised, yes, closes, opens('three')]).at(-1)).toEqual({ open: 'three', ask: false, answer: undefined });
  });
});
