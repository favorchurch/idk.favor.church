// "What idk knows about you": one page for everything that is yours. What idk may use to suggest
// things, your history and how long it is kept, your privacy in Ask (how conversations are kept and
// who has ever opened one), what you sent to B3, your Basecamp connection, and B3's motion. Every control acts on your
// own records only. Permissions are shown here and cannot be changed here: Rock Security owns them.
import { useEffect, useState } from 'react';
import * as api from '../api/client';
import { ApiError } from '../api/http';
import { Link, navigate } from '../app/router';
import { SIGNAL_KIND } from '../data/people';
import type { Signal } from '../data/types';
import { Confirm, Switch, Title } from '../components/ui';
import { CAMPUSES } from '../data/taxonomy';
import { accessLine, PASSKEY_TROUBLE, PRIVACY } from '../data/privacy';
import { DeviceError, deviceSupported, enable, forget } from '../services/device';
import { canSee, conversationsOf, gapsOf, VISIBILITY_LABEL } from '../store/access';
import { setCorner } from '../store/layout';
import { actions, devicePreferred, isLocked, loadPrivacy, personalOf, refreshConversations, shownTitle, useStore, useViewer } from '../store/store';

/**
 * What went wrong turning a passkey on, as the page says it. The service's own refusals (too slow,
 * too many) are said as themselves, and the service not answering is not blamed on the passkey.
 */
export function troubleOf(error: unknown): string {
  if (error instanceof DeviceError) return error.code;
  if (error instanceof ApiError) {
    if (error.code === 'challenge_expired' || error.code === 'too_many_keys') return error.code;
    return error.status === 0 || error.status >= 500 ? 'unavailable' : 'refused';
  }
  return 'refused';
}

type Asking = 'conversations' | 'reading' | 'basecamp' | 'device-on' | 'device-off' | null;

export function YouPage() {
  const viewer = useViewer();
  const state = useStore((s) => s);
  const mine = personalOf(state, viewer.id);
  const [asking, setAsking] = useState<Asking>(null);
  const [deleteTrouble, setDeleteTrouble] = useState('');
  const [passkey, setPasskey] = useState<{ busy: boolean; trouble: string }>({ busy: false, trouble: '' });
  const [basecamp, setBasecampState] = useState<{ busy: boolean; trouble: string }>({ busy: false, trouble: '' });
  // Connecting leaves for Basecamp, and disconnecting reloads, so only a refusal comes back here.
  // It is said next to the button rather than lost, and the button stays put for another try.
  function basecampTo(on: boolean) {
    if (basecamp.busy) return;
    setBasecampState({ busy: true, trouble: '' });
    actions.setBasecamp(on).then(
      () => setBasecampState({ busy: false, trouble: '' }),
      () =>
        setBasecampState({
          busy: false,
          trouble: on
            ? 'Basecamp didn’t open. Try connecting again.'
            : 'idk couldn’t confirm the disconnect. Try again.',
        }),
    );
  }
  const privacy = state.privacy;
  const protectedOn = devicePreferred(state);
  const canAsk = state.capabilities.includes('ask');

  // Read for everyone signed in: a person who can no longer ask still has the conversations they
  // had, may still have a passkey on, and is still owed their access log.
  useEffect(() => {
    void loadPrivacy();
  }, []);
  const showPrivacy = canAsk || Boolean(privacy && (privacy.accessLog.length > 0 || protectedOn));

  async function turnOn() {
    setPasskey({ busy: true, trouble: '' });
    let unlocked = true;
    try {
      const { unlocked: opened, ...key } = await enable();
      unlocked = opened;
      actions.keyAdded(key);
    } catch (error) {
      setPasskey({ busy: false, trouble: PASSKEY_TROUBLE[troubleOf(error)] ?? PASSKEY_TROUBLE.refused! });
      return;
    }
    // Protection is on from here. A failed re-read is not the passkey failing: saying "nothing
    // changed" would lead the person to register a second passkey.
    await loadPrivacy().catch(() => {});
    await refreshConversations().catch(() => {});
    setPasskey({ busy: false, trouble: unlocked ? '' : PASSKEY_TROUBLE.not_unlocked! });
  }

  async function turnOff() {
    setPasskey({ busy: true, trouble: '' });
    // A key is forgotten in this tab only once the service has turned it off. One still on is
    // kept, so its conversations stay readable here, and the page says it did not turn off.
    let failed = false;
    for (const k of privacy?.deviceKeys.filter((k) => !k.disabled) ?? []) {
      try {
        await api.disableDeviceKey(k.id);
        forget(k.id);
        actions.lockKey(k.id);
      } catch {
        failed = true;
      }
    }
    await loadPrivacy();
    await refreshConversations().catch(() => {});
    setPasskey({ busy: false, trouble: failed ? PASSKEY_TROUBLE.not_turned_off! : '' });
  }
  const conversations = conversationsOf(state, viewer);
  const filed = conversations.filter((c) => c.artifact?.state === 'submitted').length;
  // Counted by the service for every conversation, not only the ones opened in this tab.
  const counts = conversations.map((c) => state.files[c.id] ?? { kept: 0, expired: 0 });
  const files = counts.reduce((n, c) => n + c.kept, 0);
  const expired = counts.reduce((n, c) => n + c.expired, 0);
  const attached = { length: files + expired };
  const sent = gapsOf(state, viewer);
  // With B3 means B3 has not come back yet. An answered question, or one that became work for Tech, is not waiting.
  const withB3 = sent.filter((g) => g.status === 'received' || g.status === 'researching').length;
  const opened = Object.keys(mine.reading).length;
  const signals = state.signals;
  // What a person does in Rock is its own switch, below, and is off until they turn it on.
  const kinds = ([...new Set(signals.map((s) => s.kind))] as Signal['kind'][]).filter((k) => k !== 'feature');
  const rock = signals.filter((s) => s.kind === 'feature');
  const rockOn = mine.suggestions && mine.rockUsage;
  const tiers = (['signed-in', 'leaders', 'staff'] as const).filter((v) => canSee(viewer, v));

  useEffect(() => setCorner({ context: 'you', slot: null, inset: 0, pose: null }), []);
  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);

  return (
    <div className="page__in page page--narrow you">
      <Title className="title--l">what idk knows about you</Title>
      <p className="dek">
        Everything here is yours. Your history and suggestions are for you alone, and your conversations and files are
        encrypted. <a href="#privacy">Your privacy</a> says exactly who could ever open a conversation.
      </p>

      <section aria-labelledby="y-you">
        <Title as="h2" className="title--m" id="y-you">
          you
        </Title>
        <dl className="ledger">
          <div className="ledger__row">
            <dt>Signed in as</dt>
            <dd>
              <span>
                <strong>{viewer.name}</strong>, {viewer.role.charAt(0).toLowerCase() + viewer.role.slice(1)}
              </span>
            </dd>
          </div>
          <div className="ledger__row">
            <dt>You can read</dt>
            <dd>
              <span>{tiers.map((t) => VISIBILITY_LABEL[t]).join(', ')}</span>
            </dd>
          </div>
          <div className="ledger__row">
            <dt>You can also</dt>
            <dd>
              <span>
                {[
                  viewer.idkRock && 'file requests to Tech',
                  viewer.canWrite && 'write and correct articles',
                  viewer.owns.length > 0 && `decide in ${viewer.owns.join(' and ')}`,
                ]
                  .filter(Boolean)
                  .join(', ') || 'Nothing else yet.'}
              </span>
              <span className="ledger__sub">These come from Rock Security. idk cannot change them.</span>
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="suggestions">
        <Title as="h2" className="title--m" id="suggestions">
          suggestions
        </Title>
        <p className="quiet">
          idk can suggest articles from your role and your own requests here. It never suggests an article you cannot open,
          and nobody else sees what it suggests. It does not look at what you do in Rock unless you turn that on.
        </p>
        <div className="settings">
          <Switch
            label="Suggest articles for me"
            note="Off means idk uses nothing below, and your knowledge page shows no suggestions."
            on={mine.suggestions}
            onChange={(on) => actions.setSuggestions(viewer.id, on)}
          />
          {kinds.map((kind) => {
            const on = mine.suggestions && !mine.signalsOff.includes(kind);
            return (
              <Switch
                key={kind}
                label={SIGNAL_KIND[kind].name}
                disabled={!mine.suggestions}
                on={on}
                onChange={(next) => actions.setSignalKind(viewer.id, kind, next)}
                note={
                  <>
                    {SIGNAL_KIND[kind].about}
                    <span className="signals">
                      {signals
                        .filter((s) => s.kind === kind)
                        .map((s) => (
                          <span key={s.id}>
                            <strong>{s.label}.</strong> From {s.source.charAt(0).toLowerCase() + s.source.slice(1)}.
                          </span>
                        ))}
                    </span>
                  </>
                }
              />
            );
          })}
          {kinds.length === 0 && <p className="empty">idk has nothing about you to suggest from yet.</p>}
          <Switch
            label={
              <>
                {SIGNAL_KIND.feature.name} <span className="tag">Off unless you turn it on</span>
              </>
            }
            disabled={!mine.suggestions}
            on={rockOn}
            onChange={(next) => actions.setRockUsage(viewer.id, next)}
            note={
              <>
                Which Rock features you use, and where you get stuck, so idk can suggest the guide for it. This is off for
                everyone until they choose it. Turn it off again and idk stops at once and forgets what it had.
                {rockOn && rock.length > 0 && (
                  <span className="signals">
                    {rock.map((s) => (
                      <span key={s.id}>
                        <strong>{s.label}.</strong> From {s.source.charAt(0).toLowerCase() + s.source.slice(1)}.
                      </span>
                    ))}
                  </span>
                )}
              </>
            }
          />
          <div className="setting">
            <div className="switch__text">
              <label className="switch__label" htmlFor="you-campus">
                My campus
              </label>
              <span className="switch__note">
                Articles show your campus’s guidance first. You choose it here. idk does not work it out from Rock.
              </span>
            </div>
            <select id="you-campus" value={mine.campus ?? ''} onChange={(e) => actions.setCampus(viewer.id, e.target.value || null)}>
              <option value="">Not chosen</option>
              {CAMPUSES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
        </div>
        {mine.dismissed.length > 0 && (
          <p className="quiet">
            You said {mine.dismissed.length} {mine.dismissed.length === 1 ? 'suggestion was' : 'suggestions were'} not useful.{' '}
            <button className="textbtn" onClick={() => actions.restoreSuggestions(viewer.id)}>
              bring {mine.dismissed.length === 1 ? 'it' : 'them'} back
            </button>
          </p>
        )}
      </section>

      <section aria-labelledby="history">
        <Title as="h2" className="title--m" id="history">
          your history
        </Title>
        <div className="settings">
          <div className="setting">
            <div className="switch__text">
              <span className="switch__label">Conversations</span>
              <span className="switch__note">
                {conversations.length === 0
                  ? 'You have none.'
                  : `${conversations.length} ${conversations.length === 1 ? 'conversation' : 'conversations'}. Delete one from the sidebar, or all of them here.`}{' '}
                <strong>Kept until you delete them.</strong> Deleting takes the messages, the request drafts, and the
                files. A request you already filed stays in Basecamp.
                {deleteTrouble && (
                  <strong role="alert">
                    {' '}
                    {deleteTrouble}
                  </strong>
                )}
              </span>
            </div>
            <button className="btn btn--line btn--s" disabled={!conversations.length} onClick={() => setAsking('conversations')}>
              delete all
            </button>
          </div>
          <Switch
            label="Remember what I read"
            note="Powers “keep reading” and “recently viewed” on your knowledge page. Off means nothing you open is remembered."
            on={!mine.historyPaused}
            onChange={(on) => actions.setHistoryPaused(viewer.id, !on)}
          />
          <div className="setting">
            <div className="switch__text">
              <span className="switch__label">Reading history</span>
              <span className="switch__note">
                {opened === 0 ? 'Nothing is remembered.' : `${opened} ${opened === 1 ? 'article' : 'articles'} remembered.`}{' '}
                <strong>Kept until you clear it.</strong> Your stars are kept separately and are not cleared.
              </span>
            </div>
            <button className="btn btn--line btn--s" disabled={!opened} onClick={() => setAsking('reading')}>
              clear
            </button>
          </div>
          <div className="setting" id="files">
            <div className="switch__text">
              <span className="switch__label">Files and attachments</span>
              <span className="switch__note">
                {attached.length === 0
                  ? 'You have attached none.'
                  : `${files} kept now${expired ? `, ${expired} expired` : ''}.`}{' '}
                <strong>Kept for 30 days, then deleted.</strong> The conversation keeps the file’s name, so you can see what
                was there. idk has no hidden copy, so an expired file cannot be brought back: attach it again if you need
                it. A file you filed with a request stays in Basecamp.
              </span>
            </div>
          </div>
        </div>
        <p className="quiet">
          These periods are Favor’s decision. If a storage limit ever put them at risk, Tech is told first, and nothing of
          yours is removed early without telling you. <Link to="/your-privacy-in-idk">Your privacy in idk</Link>
        </p>
      </section>

      {showPrivacy && (
        <section aria-labelledby="privacy">
          <Title as="h2" className="title--m" id="privacy">
            your privacy
          </Title>
          <p className="quiet">{PRIVACY.intro}</p>
          <div className="settings">
            <div className="setting">
              <div className="switch__text">
                <span className="switch__label">Standard protection</span>
                <span className="switch__note">{PRIVACY.standard}</span>
              </div>
            </div>
            <div className="setting">
              <div className="switch__text">
                <span className="switch__label">
                  Device protection{' '}
                  <span className="pill" data-tone={protectedOn ? 'good' : 'warn'}>
                    {protectedOn ? 'On' : 'Off'}
                  </span>
                </span>
                <span className="switch__note">
                  {PRIVACY.device}
                  {passkey.trouble && (
                    <strong role="alert">
                      {' '}
                      {passkey.trouble}
                    </strong>
                  )}
                </span>
              </div>
              {protectedOn ? (
                <button className="btn btn--line btn--s" disabled={passkey.busy} onClick={() => setAsking('device-off')}>
                  turn off
                </button>
              ) : canAsk && (
                <button
                  className="btn btn--ink btn--s"
                  disabled={passkey.busy || !deviceSupported() || privacy === null}
                  onClick={() => setAsking('device-on')}
                >
                  {passkey.busy ? 'waiting for your passkey' : 'turn on'}
                </button>
              )}
            </div>
            <div className="setting">
              <div className="switch__text">
                <span className="switch__label">Where your words go</span>
                <span className="switch__note">{PRIVACY.claude}</span>
              </div>
            </div>
          </div>
          <Title as="h3" className="title--s" id="access-log">
            your access log
          </Title>
          {privacy && privacy.accessLog.length > 0 ? (
            <ul className="rows access">
              {privacy.accessLog.map((entry) => {
                const conv = conversations.find((c) => c.id === entry.conversationId);
                return (
                  <li key={entry.id}>
                    <span>{accessLine(entry, conv ? shownTitle(conv, isLocked(state, conv)) : null)}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="empty">{privacy ? PRIVACY.noLog : 'Your access log could not be read just now.'}</p>
          )}
        </section>
      )}

      <section aria-labelledby="y-sent">
        <Title as="h2" className="title--m" id="y-sent">
          questions you sent to B3
        </Title>
        <div className="settings">
          <div className="setting">
            <div className="switch__text">
              <span className="switch__label">Sent to B3</span>
              <span className="switch__note">
                {sent.length === 0
                  ? 'You have sent none.'
                  : `${sent.length} sent, ${withB3} still with B3.`}{' '}
                Nothing from a conversation reaches B3 unless you send it, and you see exactly what goes first. Take one back
                and B3 deletes what you shared.
              </span>
            </div>
            <Link className="btn btn--line btn--s" to="/knowledge/sent">
              see them
            </Link>
          </div>
        </div>
      </section>

      {(viewer.idkRock || state.basecampAvailable) && (
        <section aria-labelledby="basecamp">
          <Title as="h2" className="title--m" id="basecamp">
            Basecamp
          </Title>
          <div className="settings">
            <div className="setting">
              <div className="switch__text">
                <span className="switch__label">
                  Your Basecamp account{' '}
                  <span className="pill" data-tone={state.basecampConnected ? 'good' : 'warn'}>
                    {state.basecampConnected ? 'Connected' : 'Not connected'}
                  </span>
                </span>
                <span className="switch__note">
                  Requests are filed as you, through your own connection, and only after you confirm each one. B3 never files
                  anything for you. <Link to="/connect-basecamp">How the connection works</Link>
                  {basecamp.trouble && (
                    <strong role="alert">
                      {' '}
                      {basecamp.trouble}
                    </strong>
                  )}
                </span>
              </div>
              {state.basecampConnected ? (
                <button
                  className="btn btn--line btn--s"
                  aria-busy={basecamp.busy || undefined}
                  disabled={basecamp.busy}
                  onClick={() => setAsking('basecamp')}
                >
                  disconnect
                </button>
              ) : (
                <button
                  className="btn btn--ink btn--s"
                  aria-busy={basecamp.busy || undefined}
                  disabled={basecamp.busy}
                  onClick={() => basecampTo(true)}
                >
                  connect
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      <section aria-labelledby="y-b3">
        <Title as="h2" className="title--m" id="y-b3">
          B3
        </Title>
        <div className="settings">
          <Switch
            label="Let B3 move"
            note="Off shows B3 as a still picture. Your device’s reduced-motion setting does the same."
            on={!state.b3.paused}
            onChange={(on) => actions.setB3({ paused: !on })}
          />
          <Switch
            label="Show B3 in the corner"
            note="On for everyone to start with, on every screen. Off folds B3 into a small tab that still shows when B3 is working. B3 also steps aside while your keyboard is up."
            on={!state.b3.minimized}
            onChange={(on) => actions.setB3({ minimized: !on })}
          />
        </div>
      </section>

      {asking === 'conversations' && (
        <Confirm
          title="delete all your conversations?"
          yes="delete all of them"
          no="keep them"
          onClose={() => setAsking(null)}
          onYes={() => {
            setDeleteTrouble('');
            void actions.deleteAllConversations(viewer.id).then(
              () => navigate('/you'),
              () => setDeleteTrouble('Some of them didn’t delete. Try again in a moment.'),
            );
          }}
        >
          <p>
            All {conversations.length} go for good, with their messages, {files} attached {files === 1 ? 'file' : 'files'}, and
            any request drafts. Questions you already sent to B3 are separate: take those back from your knowledge page.
          </p>
          {filed > 0 && (
            <p>
              The {filed} {filed === 1 ? 'request' : 'requests'} you already filed {filed === 1 ? 'stays' : 'stay'} in Basecamp.
            </p>
          )}
        </Confirm>
      )}
      {asking === 'reading' && (
        <Confirm
          title="clear your reading history?"
          yes="clear it"
          no="keep it"
          onClose={() => setAsking(null)}
          onYes={() => actions.clearReading(viewer.id)}
        >
          <p>idk forgets which articles you opened and where you stopped. Your stars stay.</p>
        </Confirm>
      )}
      {asking === 'device-on' && (
        <Confirm
          title="turn on device protection?"
          yes="turn it on"
          no="not now"
          onClose={() => setAsking(null)}
          onYes={() => void turnOn()}
        >
          {PRIVACY.turnOn.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </Confirm>
      )}
      {asking === 'device-off' && (
        <Confirm
          title="turn off device protection?"
          yes="turn it off"
          no="keep it on"
          onClose={() => setAsking(null)}
          onYes={() => void turnOff()}
        >
          <p>{PRIVACY.turnOff}</p>
        </Confirm>
      )}
      {asking === 'basecamp' && (
        <Confirm
          title="disconnect Basecamp?"
          yes="disconnect"
          no="stay connected"
          onClose={() => setAsking(null)}
          onYes={() => basecampTo(false)}
        >
          <p>
            idk will not be able to file requests as you until you connect again. Your drafts stay here, and you can still
            file in Basecamp by hand.
          </p>
        </Confirm>
      )}
    </div>
  );
}
