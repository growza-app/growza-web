import { useCallback, useState } from 'react';

/**
 * Jira GRW-809 (QA 2) — the pickup cancel dialog's "was it already cooked?" belongs to ONE order: asked and answered for #03, it is
 * neither asked nor answered for #04.
 */
export type CancelCooked = { orderId: string; answer?: boolean } | null;

export const cookedFor = (state: CancelCooked, orderId: string | undefined): { ask: boolean; answer: boolean | undefined } =>
  state !== null && state.orderId === orderId ? { ask: true, answer: state.answer } : { ask: false, answer: undefined };

/** `openFor`: the order whose cancel dialog is open. A closed dialog forgets: the same order, opened again, is asked again by the server. */
export function useCancelCooked(openFor: string | undefined) {
  const [state, setState] = useState<CancelCooked>(null);
  // Adjusted while rendering, not in an effect: no render ever shows a closed dialog's answer.
  if (openFor === undefined && state !== null) setState(null);
  const raise = useCallback((orderId: string) => setState({ orderId }), []);
  const say = useCallback((orderId: string, answer: boolean) => setState({ orderId, answer }), []);
  return { ...cookedFor(state, openFor), raise, say };
}
