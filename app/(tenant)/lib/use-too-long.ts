import { useEffect, useState } from 'react';
import { ANSWER_LIMIT_MS } from './answer-limit';

/** QA 2026-12-29 — true once `asked` has waited longer than the till's limit for its answer; null: nothing is being asked. */
export function useTooLong(asked: string | null): boolean {
  const [late, setLate] = useState<string | null>(null);
  useEffect(() => {
    setLate(null);
    if (!asked) return;
    const timer = setTimeout(() => setLate(asked), ANSWER_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [asked]);
  return asked !== null && late === asked;
}
