/**
 * GRW-805 round 11 — an answer asked for one branch is put on screen only while the screen is still at that branch. A till that moved
 * on while it was asked (Next customer, another branch's token) keeps the answer for the branch it is at.
 */
export function whileStillAt<T>(at: string | null, now: () => string | null, put: (value: T) => void): (value: T) => void {
  return (value) => {
    if (at === now()) put(value);
  };
}
