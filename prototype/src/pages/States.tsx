import { useEffect, useState } from 'react';
import { Link } from '../app/router';
import { PERSONAS } from '../data/people';
import { Title } from '../components/ui';
import { setCorner } from '../store/layout';
import { actions } from '../store/store';

/**
 * What an unauthenticated visitor gets for every address. It names no article
 * and shows no count, and it is the same page whether or not the address exists.
 */
export function SignIn() {
  const [choosing, setChoosing] = useState(false);
  useEffect(() => setCorner({ context: 'signin', slot: null, inset: 0, pose: 'hello' }), []);
  return (
    <section className="signin">
      <div className="signin__in">
        <p className="wordmark" aria-hidden="true">
          B3.
        </p>
        <h1 className="hero">I don’t know who you are yet.</h1>
        <p className="hero__sub">Sign in with your Rock account. Your conversations and your knowledge are waiting for you.</p>
        {choosing ? (
          <div className="signin__pick">
            <p className="sim sim--block">Prototype: there is no real sign-in. Choose who to be.</p>
            <ul>
              {PERSONAS.filter((p) => p.tier !== 'anonymous').map((p) => (
                <li key={p.id}>
                  <button className="btn btn--line" onClick={() => actions.signIn(p.id)}>
                    {p.name}
                  </button>
                  <span>{p.role}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <button className="btn btn--ink btn--l" onClick={() => setChoosing(true)}>
            sign in with Rock
          </button>
        )}
      </div>
    </section>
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
    <div className="page__in dontknow">
      <Title className="title--xl">can’t find that page</Title>
      <p className="lede">It might not exist, or it might not be yours to see. I can’t tell you which.</p>
      <div className="acts">
        <Link className="btn btn--ink" to="/">
          ask B3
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
    <div className="page__in dontknow">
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
