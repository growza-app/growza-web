'use client';

import { useBranch } from './BranchProvider';
import { usePickBranch } from './usePickBranch';

/**
 * QA 2026-12-12 — a screen that needs one branch said "Choose a branch at the top", but on a laptop the picker is the
 * house in the side bar, not at the top. The branches are offered here instead, as buttons, wherever the picker sits.
 * A pick does what the header's picker does: it becomes everyone's branch, and the address follows where it carries one.
 */
export function ChooseBranchHere({ text }: { text: string }) {
  const branch = useBranch();
  const go = usePickBranch();
  return (
    <div className="choose-branch" role="group" aria-label={text}>
      <p className="srp-hint">{text}</p>
      <div className="choose-branch-list">
        {branch.branches.map((b) => (
          <button key={b.id} type="button" className="btn" onClick={() => go(b.id)}>
            {b.name}
          </button>
        ))}
      </div>
    </div>
  );
}
