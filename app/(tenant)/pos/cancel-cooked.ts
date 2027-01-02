/**
 * Jira GRW-809 (QA 2) — the pickup cancel dialog's "was it already cooked?" belongs to ONE order: asked and answered for #03, it is
 * neither asked nor answered for #04.
 */
export type CancelCooked = { orderId: string; answer?: boolean } | null;

export const cookedFor = (state: CancelCooked, orderId: string | undefined): { ask: boolean; answer: boolean | undefined } =>
  state !== null && state.orderId === orderId ? { ask: true, answer: state.answer } : { ask: false, answer: undefined };
