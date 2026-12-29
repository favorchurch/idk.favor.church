import { useState } from 'react';
import { useRoute } from '../app/router';
import { actions, useStore } from '../store/store';
import { BasecampMark } from './ui';

export function BasecampConnect({ className, reconnect = false }: { className: string; reconnect?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return <>
    <button type="button" className={className} disabled={busy} aria-busy={busy || undefined} onClick={() => {
      setBusy(true);
      setFailed(false);
      void actions.setBasecamp(true).catch(() => {
        setFailed(true);
        setBusy(false);
      });
    }}>
      <BasecampMark size={16} /> {reconnect ? 'reconnect Basecamp' : 'connect your Basecamp'}
    </button>
    {failed && <p role="alert">Basecamp didn’t open. Try connecting again.</p>}
  </>;
}

export function BasecampOutcome() {
  const outcome = useRoute().query.get('connection');
  const connected = useStore((s) => s.basecampConnected);
  if (outcome === 'denied') return <p role="status">Basecamp connection was canceled. You can try again.</p>;
  if (outcome === 'failed' || (outcome === 'connected' && !connected)) {
    return <p role="status">idk couldn’t connect Basecamp. Try again with the Basecamp account you use at Favor.</p>;
  }
  if (outcome === 'connected') return <p role="status">Basecamp is connected.</p>;
  return null;
}
