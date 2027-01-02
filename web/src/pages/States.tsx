import { useEffect, useState } from 'react';
import { Link } from '../app/router';
import { Title } from '../components/ui';
import { setCorner } from '../store/layout';
import { actions } from '../store/store';

/**
 * What an unauthenticated visitor gets for every address. It names no article
 * and shows no count, and it is the same page whether or not the address exists.
 */
const SIGN_IN_PROBLEMS = {
  expired: 'That sign-in took longer than idk waits. Sign in again. If you just registered, you won’t need to do it twice.',
  refused: 'That sign-in didn’t finish. Sign in again. If it keeps happening, ask the Tech team.',
  'not-in-rock':
    'Rock doesn’t have you yet. idk finds you in Rock by your verified email, and it didn’t find a match. Ask the Tech team to add that email to your Rock record, then sign in again.',
} as const;

/** What the callback said about a sign-in that did not finish, read once and then removed from the address. */
function takeSignInProblem(): string | null {
  const url = new URL(location.href);
  const problem = url.searchParams.get('signin');
  if (problem === null) return null;
  url.searchParams.delete('signin');
  history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  return Object.hasOwn(SIGN_IN_PROBLEMS, problem) ? SIGN_IN_PROBLEMS[problem as keyof typeof SIGN_IN_PROBLEMS] : null;
}

export function SignIn() {
  useEffect(() => setCorner({ context: 'signin', slot: null, inset: 0, pose: 'hello' }), []);
  const [problem] = useState(takeSignInProblem);
  return (
    <section className="signin">
      <div className="signin__in">
        <p className="wordmark" aria-hidden="true">
          idk.
        </p>
        <h1 className="hero">idk who you are yet.</h1>
        <p className="hero__sub">Sign in with your Rock account. Your conversations and your knowledge are waiting for you.</p>
        {problem !== null && (
          <p className="signin__problem" role="status">
            {problem}
          </p>
        )}
        <button className="btn btn--ink btn--l" onClick={() => actions.signIn()}>
          sign in with Rock
        </button>
      </div>
    </section>
  );
}

/** The service could not be reached, or did not answer. Nothing about the person is shown or guessed. */
export function Unavailable() {
  useEffect(() => setCorner({ context: 'lost', slot: null, inset: 0, pose: 'confused' }), []);
  return (
    <div className="page__in idk">
      <Title className="title--xl">idk can’t reach itself</Title>
      <p className="lede">The service did not answer. Nothing you did was lost. Try again in a moment.</p>
      <div className="acts">
        <button className="btn btn--ink" onClick={() => location.reload()}>
          try again
        </button>
      </div>
    </div>
  );
}

/**
 * A page that exists as far as idk knows, but did not load this time: the service did not answer.
 * Unlike "idk that page", it says so, and offers to try again in place.
 */
export function NotLoaded({ onRetry }: { onRetry: () => void }) {
  useEffect(() => setCorner({ context: 'lost', slot: null, inset: 0, pose: 'confused' }), []);
  return (
    <div className="page__in idk">
      <Title className="title--xl">idk couldn’t open that page</Title>
      <p className="lede">The service did not answer this time. Try again in a moment.</p>
      <div className="acts">
        <button className="btn btn--ink" onClick={onRetry}>
          try again
        </button>
      </div>
    </div>
  );
}

/**
 * Signed in, but Rock does not hold the person as active, so idk has nothing for them. Their name,
 * and anything else about them, is not shown: only what to do next.
 */
export function NoAccess() {
  const [signOutFailed, setSignOutFailed] = useState(false);

  function signOut() {
    setSignOutFailed(false);
    void actions.signOut().catch(() => setSignOutFailed(true));
  }

  useEffect(() => setCorner({ context: 'lost', slot: null, inset: 0, pose: 'think' }), []);
  return (
    <div className="page__in idk">
      <Title className="title--xl">idk can’t let you in yet</Title>
      <p className="lede">
        You signed in, but Rock doesn’t show you as an active person right now. Ask your team leader or the Tech team to
        check your Rock record, then sign in again.
      </p>
      <div className="acts">
        <button className="btn btn--ink" onClick={signOut}>
          sign out
        </button>
      </div>
      {signOutFailed && <p role="alert">Couldn’t sign out. Try again.</p>}
    </div>
  );
}

/**
 * One page for "does not exist" and "not yours to see". The two are
 * indistinguishable on purpose, so an address never confirms that an article,
 * a conversation or a decision exists.
 */
export function NotFound() {
  useEffect(() => setCorner({ context: 'lost', slot: null, inset: 0, pose: 'confused' }), []);
  return (
    <div className="page__in idk">
      <Title className="title--xl">idk that page</Title>
      <p className="lede">It might not exist, or it might not be yours to see. I can’t tell you which.</p>
      <div className="acts">
        <Link className="btn btn--ink" to="/">
          ask idk
        </Link>
        <Link className="btn btn--line" to="/knowledge">
          open your knowledge
        </Link>
      </div>
    </div>
  );
}

/** Seeing an article and changing it are separate permissions. */
export function NotAllowed({ what, back }: { what: string; back: string }) {
  useEffect(() => setCorner({ context: 'lost', slot: null, inset: 0, pose: 'think' }), []);
  return (
    <div className="page__in idk">
      <Title className="title--l">not yours to change</Title>
      <p className="lede">{what} That permission comes from Rock Security.</p>
      <div className="acts">
        <Link className="btn btn--ink" to={back}>
          go back
        </Link>
      </div>
    </div>
  );
}
