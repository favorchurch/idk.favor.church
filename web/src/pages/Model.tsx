// The operator's model settings: the key idk uses to answer, and whether it answers with the model
// or the mock. For someone with `operate`, and nobody else: anyone else gets the page of an
// address that does not exist, and the service answers 404.
//
// The key is typed here and sent once. The field is emptied the moment it is sent, whatever the
// answer, and the key is never drawn back: the service does not return it, so this page could not
// show it if it tried. It is never put in the address, storage, or an error message.
import { useEffect, useId, useRef, useState } from 'react';
import * as api from '../api/client';
import { ApiError } from '../api/http';
import type { ModelSettings, OperatorUsage } from '../api/types';
import { UsageMeter } from '../components/Usage';
import { Confirm, fmtDate, Switch, Title } from '../components/ui';
import { setCorner } from '../store/layout';
import { useStore, useViewer } from '../store/store';
import { NotFound } from './States';

/** The service's own shape check, so a slip is caught before anything is sent. */
const LOOKS_LIKE_A_KEY = /^[\x21-\x7e]{8,512}$/;

const usd = (n: number) => `US$${n.toFixed(2).replace(/\.00$/, '')}`;

type Asking = 'live-on' | 'clear' | null;

function said(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'key_not_set') return 'Save a key first. Live answers need one.';
    if (error.code === 'live_not_available') {
      return 'This deployment is set to answer with the mock, so live answers cannot be turned on here. Tech changes that setting where idk is deployed.';
    }
    if (error.code === 'invalid_request') return 'That does not look like an API key. It is one line, with no spaces.';
    if (error.code === 'origin_not_allowed') return 'idk would not take that from this page. Reload it and try again.';
  }
  return 'idk could not confirm that change. Reload this page to check the settings before trying again.';
}

export function ModelPage() {
  const operator = useStore((s) => s.capabilities.includes('operate'));
  const viewer = useViewer();
  const [got, setGot] = useState<{ settings: ModelSettings | null; failed: boolean }>({ settings: null, failed: false });
  const [attempt, setAttempt] = useState(0);
  const [usage, setUsage] = useState<OperatorUsage | null>(null);
  const [usageError, setUsageError] = useState(false);
  // The usage settings as the service last said them. Until it has, there is nothing to change: a
  // form filled with made-up values could save them. Once the operator starts typing, a later
  // reading does not overwrite what they typed.
  const [usageConfig, setUsageConfig] = useState<OperatorUsage['settings'] | null>(null);
  // A ref, not state: a reading that answers after the operator started typing must see that they did.
  const usageTyped = useRef(false);
  const [usageSaved, setUsageSaved] = useState<{ ok: boolean; said: string } | null>(null);
  const [savingUsage, setSavingUsage] = useState(false);
  // Usage is read on a timer, on asking and after a save. An answer to a read that started before
  // the newest read, or before a save, is older than what is on screen, so it is dropped.
  const usageReads = useRef(0);
  const usageWrites = useRef(0);
  const readUsage = (apply: (value: OperatorUsage) => void, failed: () => void) => {
    const read = ++usageReads.current;
    const writes = usageWrites.current;
    const current = () => read === usageReads.current && writes === usageWrites.current;
    return api.adminUsage().then(
      (value) => { if (current()) apply(value); },
      () => { if (current()) failed(); },
    );
  };
  const [hasInput, setHasInput] = useState(false);
  const [hasAdminInput, setHasAdminInput] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState<Asking>(null);
  const field = useRef<HTMLInputElement>(null);
  const adminField = useRef<HTMLInputElement>(null);
  const noteLine = useRef<HTMLParagraphElement>(null);
  const adminId = useId();
  const keyId = useId();
  const helpId = useId();

  useEffect(() => setCorner({ context: 'knowledge', slot: null, inset: 0, pose: null }), []);
  useEffect(() => {
    if (!operator) return;
    api
      .adminModel()
      .then((settings) => setGot({ settings, failed: false }))
      .catch(() => setGot({ settings: null, failed: true }));
  }, [operator, attempt]);
  useEffect(() => {
    if (!operator) return;
    let live = true;
    const read = () =>
      readUsage(
        (value) => {
          if (!live) return;
          setUsage(value);
          setUsageError(false);
          setUsageConfig((had) => had ?? value.settings);
        },
        () => live && setUsageError(true),
      );
    void read();
    const timer = window.setInterval(() => void read(), 60_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [operator]);
  if (!operator) return <NotFound />;
  // An emptied number field is held as NaN, so it stays empty on screen instead of turning into 0.
  const usageComplete = usageConfig !== null && !Number.isNaN(usageConfig.limitUsd) && !Number.isNaN(usageConfig.resetDay);

  const s = got.settings;

  /** Run one change. Its answer is the new state; a refusal says why and changes nothing. */
  async function run(change: () => Promise<ModelSettings>, done: string, after?: () => void) {
    setBusy(true);
    setNote('');
    try {
      setGot({ settings: await change(), failed: false });
      setNote(done);
      after?.();
    } catch (error) {
      setNote(said(error));
    } finally {
      setBusy(false);
      // The control that was pressed may be gone now (the billing stop section) or was disabled
      // while it ran: keep keyboard and screen reader users at the result rather than the top.
      requestAnimationFrame(() => {
        const at = document.activeElement;
        if (!at || at === document.body) noteLine.current?.focus();
      });
    }
  }

  function save() {
    const input = field.current;
    if (input === null || input.value === '') return;
    // Keep the key out of React state and clear the DOM before awaiting anything.
    const typed = input.value;
    input.value = '';
    setHasInput(false);
    if (!LOOKS_LIKE_A_KEY.test(typed)) {
      setNote('That does not look like an API key. It is one line, with no spaces.');
      field.current?.focus();
      return;
    }
    void run(() => api.saveModelKey(typed), 'Saved. idk keeps it sealed and will not show it again.');
  }

  // Usage read now, rather than at the next minute: after the admin key changes, the service reads
  // it from another source.
  const refreshUsage = () =>
    void readUsage((value) => { setUsage(value); setUsageError(false); if (!usageTyped.current) setUsageConfig(value.settings); }, () => setUsageError(true));

  function saveAdmin() {
    const input = adminField.current;
    if (!input || !input.value) return;
    const typed = input.value;
    input.value = '';
    setHasAdminInput(false);
    if (!/^sk-ant-admin[\x21-\x7e]{1,500}$/.test(typed)) {
      setNote('That does not look like an Anthropic Admin API key.');
      input.focus();
      return;
    }
    void run(() => api.saveAdminKey(typed), 'Admin key saved. idk will not show it again.', refreshUsage);
  }

  const who = (by: string | null) => (by === null ? '' : by === viewer.id ? 'you' : 'another operator');

  return (
    <div className="page__in page page--narrow">
      <Title className="title--l">model</Title>
      <p className="dek">
        The key idk answers with, and whether it answers with the model or with the mock. Only operators see this page.
      </p>

      {got.failed ? (
        <>
          <p className="quiet" role="alert">
            idk could not load the model settings. The service did not answer this time.
          </p>
          <div className="acts">
            <button type="button" className="btn btn--line" onClick={() => { setGot({ settings: null, failed: false }); setAttempt((n) => n + 1); }}>
              try again
            </button>
          </div>
        </>
      ) : s === null ? (
        <p className="quiet loading" aria-busy="true">
          Getting the settings…
        </p>
      ) : (
        <>
          <section aria-labelledby="model-live">
            <Title as="h2" className="title--m" id="model-live">
              live answers
            </Title>
            <div className="settings">
              <Switch
                label={
                  <>
                    Answer with {s.model}{' '}
                    <span className="pill" data-tone={s.stopped ? 'bad' : s.live ? 'good' : 'warn'}>
                      {s.stopped ? 'Stopped' : s.live ? 'On' : 'Off'}
                    </span>
                  </>
                }
                note={
                  s.stopped ? (
                    <>
                      idk stopped itself and answers nobody: {s.stopped.reason} (since {fmtDate(s.stopped.since)}). Check spend in
                      Anthropic’s console first, then turn live answers on again.
                    </>
                  ) : s.live ? (
                    <>Every answer goes to the model, {s.effort} effort, and is counted against the budget below.</>
                  ) : !s.available ? (
                    <>This deployment is set to answer with the mock, so live answers cannot be turned on here.</>
                  ) : !s.credential.set ? (
                    <>Off. idk answers with the mock. Save a key to be able to turn this on.</>
                  ) : (
                    <>Off. idk answers with the mock. Nothing is sent to the model.</>
                  )
                }
                on={s.live}
                disabled={busy || (!s.live && (!s.available || !s.credential.set))}
                onChange={(on) => {
                  if (on) setAsking('live-on');
                  else void run(() => api.setModelLive(false), 'Live answers are off. idk answers with the mock.');
                }}
              />
            </div>
          </section>

          {s.providerExhausted && <section className="callout" aria-label="Provider billing stopped">
            <p>The provider reported a billing problem. Check the organisation's billing before clearing this stop.</p>
            <button type="button" className="btn btn--line" disabled={busy} onClick={() => void run(() => api.clearProviderExhaustion(), 'The provider billing stop is cleared.')}>clear billing stop</button>
          </section>}

          <section aria-labelledby="model-key">
            <Title as="h2" className="title--m" id="model-key">
              the key
            </Title>
            <form
              className="form"
              autoComplete="off"
              onSubmit={(ev) => {
                ev.preventDefault();
                if (!busy) save();
              }}
            >
              <p className="quiet">
                {s.credential.set
                  ? `A key is saved. Set ${s.credential.setAt ? fmtDate(s.credential.setAt) : ''}${who(s.credential.setBy) ? ` by ${who(s.credential.setBy)}` : ''}. idk cannot show it again, to anyone.`
                  : 'No key is saved yet.'}
              </p>
              <label htmlFor={keyId}>{s.credential.set ? 'Replace it with a new key' : 'Anthropic API key'}</label>
              <input
                id={keyId}
                ref={field}
                type="password"
                disabled={busy}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                data-1p-ignore="true"
                data-lpignore="true"
                className="mono"
                onChange={(ev) => setHasInput(ev.target.value !== '')}
                aria-describedby={helpId}
              />
              <p className="help" id={helpId}>
                It is sealed as soon as it arrives, and only the part of idk that answers can open it. idk does not check it with
                Anthropic: a wrong key shows up as the first answer that fails.
              </p>
              <div className="acts">
                <button className="btn btn--ink" disabled={busy || !hasInput}>
                  save the key
                </button>
                {s.credential.set && (
                  <button type="button" className="btn btn--line" disabled={busy} onClick={() => setAsking('clear')}>
                    clear the key
                  </button>
                )}
              </div>
            </form>
          </section>

          <section aria-labelledby="model-admin-key">
            <Title as="h2" className="title--m" id="model-admin-key">organisation usage key</Title>
            <form className="form" autoComplete="off" onSubmit={(event) => { event.preventDefault(); if (!busy) saveAdmin(); }}>
              <p className="quiet">{s.adminCredential.set ? 'An admin key is saved. idk cannot show it again.' : 'No admin key is saved yet.'}</p>
              <label htmlFor={adminId}>Anthropic Admin API key</label>
              <input id={adminId} ref={adminField} type="password" disabled={busy} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} data-1p-ignore="true" data-lpignore="true" className="mono" onChange={(event) => setHasAdminInput(event.target.value !== '')} />
              <div className="acts">
                <button className="btn btn--ink" disabled={busy || !hasAdminInput}>save admin key</button>
                {s.adminCredential.set && <button type="button" className="btn btn--line" disabled={busy} onClick={() => void run(() => api.clearAdminKey(), 'The admin key is cleared.', refreshUsage)}>clear admin key</button>}
              </div>
            </form>
          </section>

          <section aria-labelledby="model-usage">
            <Title as="h2" className="title--m" id="model-usage">our usage</Title>
            {!s.adminCredential.set && <p className="quiet">Add an admin key to see organisation usage.</p>}
            {usage?.percent != null && <UsageMeter percent={usage.percent} resetsAt={usage.resetsAt} />}
            {usage && <>
              <p>{usage.source === 'admin' ? 'Organisation usage' : 'idk usage ledger'}: {usage.spentUsd === null ? 'not available' : `${usd(usage.spentUsd)} of ${usd(usage.limitUsd)}`}</p>
              {usage.updatedAt && <p className="quiet">Updated {new Date(usage.updatedAt).toLocaleString()}</p>}
              {usage.failed && <p className="quiet" role="status">The latest update failed. Showing the last available reading.</p>}
            </>}
            {usageError && <p role="status">Usage is not available right now.</p>}
            <button type="button" className="btn btn--line" onClick={refreshUsage}>refresh usage</button>
            {usageConfig === null ? (
              <p className="quiet">The usage settings can be changed once idk has read them.</p>
            ) : (
            <form className="form" onSubmit={(event) => {
              event.preventDefault();
              if (savingUsage || !usageComplete) return;
              setUsageSaved(null);
              setSavingUsage(true);
              usageWrites.current += 1;
              void api
                .configureUsage(usageConfig)
                .then((value) => {
                  setUsage(value);
                  setUsageConfig(value.settings);
                  usageTyped.current = false;
                  setUsageError(false);
                  setUsageSaved({ ok: true, said: 'Usage settings saved.' });
                })
                .catch((error: unknown) =>
                  setUsageSaved({
                    ok: false,
                    said: error instanceof ApiError && error.detail.length
                      ? error.detail.join(' ')
                      : error instanceof ApiError && error.status === 400
                        ? 'idk did not take those settings. Check the limit, day and time.'
                        : 'The usage settings did not save. Try again.',
                  }),
                )
                .finally(() => setSavingUsage(false));
            }} onChange={() => { usageTyped.current = true; }}>
              <label>Monthly organisation limit (US$)<input type="number" min="0.01" max="1000000" step="0.01" value={Number.isNaN(usageConfig.limitUsd) ? '' : usageConfig.limitUsd} onChange={(event) => setUsageConfig({ ...usageConfig, limitUsd: event.target.value === '' ? Number.NaN : Number(event.target.value) })} /></label>
              <label>Reset day (UTC)<input type="number" min="1" max="31" step="1" value={Number.isNaN(usageConfig.resetDay) ? '' : usageConfig.resetDay} onChange={(event) => setUsageConfig({ ...usageConfig, resetDay: event.target.value === '' ? Number.NaN : Number(event.target.value) })} /></label>
              <label>Reset time (UTC)<input type="time" value={`${String(usageConfig.resetHour).padStart(2, '0')}:${String(usageConfig.resetMinute).padStart(2, '0')}`} onChange={(event) => { const [hour, minute] = event.target.value.split(':').map(Number); if (hour !== undefined && minute !== undefined) setUsageConfig({ ...usageConfig, resetHour: hour, resetMinute: minute }); }} /></label>
              <button className="btn btn--line" disabled={savingUsage || !usageComplete} aria-busy={savingUsage}>save usage settings</button>
              {usageSaved && <p className={usageSaved.ok ? 'quiet' : 'callout callout--warn'} role={usageSaved.ok ? 'status' : 'alert'}>{usageSaved.said}</p>}
            </form>
            )}
          </section>

          <section aria-labelledby="model-budget">
            <Title as="h2" className="title--m" id="model-budget">
              the budget
            </Title>
            <p>
              {usd(s.budget.spentUsd)} of {usd(s.budget.limitUsd)} used or reserved this month. It starts again on {fmtDate(s.budget.resetsOn)}.
            </p>
            <p className="quiet">
              idk checks the budget before each call. The final cost can be higher than the amount set aside, so keep a spend limit in Anthropic too.
            </p>
          </section>
        </>
      )}

      <p className="quiet" role="status" ref={noteLine} tabIndex={-1}>
        {note}
      </p>

      {asking === 'live-on' && (
        <Confirm
          title="turn live answers on?"
          yes="turn them on"
          onClose={() => setAsking(null)}
          onYes={() => {
            setAsking(null);
            void run(() => api.setModelLive(true), 'Live answers are on.');
          }}
        >
          <p>
            From the next question, idk answers with {s?.model ?? 'the model'} using the saved key, and each answer is paid for from the
            monthly budget.
          </p>
        </Confirm>
      )}
      {asking === 'clear' && (
        <Confirm
          title="clear the key?"
          yes="clear it"
          onClose={() => setAsking(null)}
          onYes={() => {
            setAsking(null);
            void run(() => api.clearModelKey(), 'The key is cleared, and live answers are off.');
          }}
        >
          <p>
            {s?.stopped
              ? 'idk forgets the key, but stays stopped. To answer live again, save a key and check spend before turning live answers on.'
              : 'idk forgets the key and goes back to answering with the mock. To use the model again, save a key and turn live answers on.'}
          </p>
        </Confirm>
      )}
    </div>
  );
}
