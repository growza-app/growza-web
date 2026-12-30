'use client';

import en from '../../messages/en.json';
import hi from '../../messages/hi.json';

/** Jira GRW-800 — never a white screen: what this device keeps could not be drawn. In both languages, for nothing else is sure here. */
export default function TillShellError() {
  return (
    <main className="account-status">
      <div className="account-status-card">
        <h1>{en.payFlow.offline.cannotOpen}</h1>
        <p role="alert">{hi.payFlow.offline.cannotOpen}</p>
        <div className="account-status-contacts">
          <button type="button" className="account-status-contact" onClick={() => window.location.reload()}>
            {en.payFlow.offline.tryAgain} · {hi.payFlow.offline.tryAgain}
          </button>
        </div>
      </div>
    </main>
  );
}
