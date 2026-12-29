let asked: Promise<boolean> | null = null;

/**
 * Renews the session cookie (`SessionRefresh`). True when the server answered, whatever it said; false when it could not be reached.
 * Callers of the same moment share one request: back in the app, `SessionRefresh` and `LiveRefresh` both ask.
 */
export function renewSession(): Promise<boolean> {
  if (!asked) {
    asked = fetch('/api/v1/auth/refresh', { method: 'POST' }).then(
      (res) => res.status < 500,
      () => false,
    );
    setTimeout(() => {
      asked = null;
    }, 0);
  }
  return asked;
}
