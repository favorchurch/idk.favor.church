import { useState } from 'react';
import { Link } from '../app/router';
import { PERSONAS } from '../data/people';
import { B3 } from '../components/B3';
import { Title } from '../components/ui';
import { actions } from '../store/store';

/**
 * What an unauthenticated visitor gets for every address. It names no article
 * and shows no count, and it is the same page whether or not the address exists.
 */
export function SignIn() {
  const [choosing, setChoosing] = useState(false);
  return (
    <section className="band band--ask band--full">
      <div className="wrap band__grid">
        <div className="band__main">
          <h1 className="hero">idk who you are yet.</h1>
          <p className="hero__sub">Sign in with your Rock account to ask B3 and read what Favor knows.</p>
          {choosing ? (
            <div className="signin">
              <p className="sim sim--block">Prototype: there is no real sign-in. Choose who to be.</p>
              <ul className="plain">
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
        <div className="band__b3">
          <B3 scale={3} context="signin" pose="hello" />
        </div>
      </div>
    </section>
  );
}

/**
 * One page for "does not exist" and "not yours to see". The two are
 * indistinguishable on purpose, so an address never confirms an article exists.
 */
export function NotFound() {
  return (
    <div className="wrap idk idk--page">
      <div>
        <Title className="title--xl">idk that page</Title>
        <p className="lede">It might not exist, or it might not be yours to see. I can’t tell you which.</p>
        <div className="acts">
          <Link className="btn btn--ink" to="/knowledge">
            search knowledge
          </Link>
          <Link className="btn btn--line" to="/">
            ask B3
          </Link>
        </div>
      </div>
      <B3 scale={2} context="lost" pose="confused" />
    </div>
  );
}

/** Seeing an article and editing it are separate permissions. */
export function NotAllowed({ what, back }: { what: string; back: string }) {
  return (
    <div className="wrap idk idk--page">
      <div>
        <Title className="title--l">not yours to change</Title>
        <p className="lede">{what} That permission comes from Rock Security.</p>
        <div className="acts">
          <Link className="btn btn--ink" to={back}>
            go back
          </Link>
        </div>
      </div>
      <B3 scale={2} context="lost" pose="think" />
    </div>
  );
}
