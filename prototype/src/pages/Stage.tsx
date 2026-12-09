// The design stage. Not part of the product: a single page for whoever is
// approving the design, with live previews, the motion language and the tokens.
import { useEffect, useRef, useState } from 'react';
import { Link } from '../app/router';
import { PERSONAS } from '../data/people';
import { B3 } from '../components/B3';
import { Seal, Stripe, Title } from '../components/ui';

const SCREENS = [
  { path: '/', label: 'ask' },
  { path: '/knowledge', label: 'knowledge' },
  { path: '/basecamp-101', label: 'article' },
  { path: '/email-cut-offs', label: 'flagged article' },
  { path: '/knowledge?q=parking', label: 'no answer' },
  { path: '/review', label: 'review' },
  { path: '/not-a-real-page', label: 'not found' },
];

function Frame({ src, w, h, label, children }: { src: string; w: number; h: number; label: string; children?: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => entry && setScale(entry.contentRect.width / w));
    ro.observe(el);
    return () => ro.disconnect();
  }, [w]);
  return (
    <figure className="frame">
      <div className="frame__box" ref={box} style={{ height: h * scale }}>
        <div className="frame__inner" style={{ width: w, height: h, transform: `scale(${scale})` }}>
          {children ?? <iframe src={src} title={label} loading="lazy" />}
        </div>
      </div>
      <figcaption>
        {label}
        <a href={src} target="_blank" rel="noopener noreferrer">
          open
        </a>
      </figcaption>
    </figure>
  );
}

const POSES: { pose: string; name: string; from: string; when: string }[] = [
  { pose: 'idle', name: 'Idle', from: 'idle, or any expired activity', when: 'Nothing to report. Where every activity lands when it ends.' },
  { pose: 'hatch', name: 'Hatch', from: 'local', when: 'Once per browser, the first time someone opens the ask page.' },
  { pose: 'research', name: 'Research', from: 'researching', when: 'Looking through articles or sources for an answer.' },
  { pose: 'read', name: 'Reading', from: 'reading, and local', when: 'Reading a source. Also reads along while you scroll an article.' },
  { pose: 'think', name: 'Thinking', from: 'reasoning', when: 'Deciding what kind of request or answer this is.' },
  { pose: 'type', name: 'Typing', from: 'drafting', when: 'Writing a reply, a draft, or new article text.' },
  { pose: 'write', name: 'Writing', from: 'revising', when: 'Revising something that already exists.' },
  { pose: 'check', name: 'Fact-check', from: 'verifying', when: 'Checking a draft against its template or sources.' },
  { pose: 'party', name: 'Celebrate', from: 'published', when: 'Only after a confirmed publication or a confirmed filing.' },
  { pose: 'confused', name: 'Unsure', from: 'uncertain', when: 'No reviewed answer exists. Also the not-found page.' },
  { pose: 'hello', name: 'Hello', from: 'local', when: 'You tapped B3, or came back after it dozed off.' },
  { pose: 'sleep', name: 'Sleeping', from: 'local', when: 'The page has been still for two minutes.' },
];

const COLOURS = [
  { name: 'Paper', hex: '#FEF1E8', v: 'paper', job: 'The ground of every page.' },
  { name: 'Ink', hex: '#121411', v: 'ink', job: 'Text, rules, the everyday button, and where you are.' },
  { name: 'Yellow', hex: '#FFB42A', v: 'yellow', job: 'Asking. The ask band, what you said, and what is new.' },
  { name: 'Blue', hex: '#007FAE', v: 'blue', job: 'Knowledge. Links use its darker text shade, #00647F.' },
  { name: 'Orange', hex: '#F45500', v: 'orange', job: 'The one action that commits: file, or publish.' },
  { name: 'Pajama mint', hex: '#A4D9BA', v: 'mint', job: 'B3. Anything it wrote, suggested, or is doing.' },
  { name: 'Jade', hex: '#70B7A1', v: 'jade', job: 'The other half of the pajama stripe.' },
];

function Replay({ label, children }: { label: string; children: (key: number) => React.ReactNode }) {
  const [n, setN] = useState(0);
  return (
    <div className="demo">
      <div className="demo__stage">{children(n)}</div>
      <button className="btn btn--line btn--s" onClick={() => setN(n + 1)}>
        replay {label}
      </button>
    </div>
  );
}

export function StagePage() {
  const [screen, setScreen] = useState(SCREENS[0]!);
  const [as, setAs] = useState('staff');
  const [back, setBack] = useState(false);
  const join = screen.path.includes('?') ? '&' : '?';
  const src = `${screen.path}${join}as=${as}&bare=1`;

  return (
    <div className="stage">
      <header className="wrap stage__head">
        <Link to="/" className="more">
          back to the prototype
        </Link>
        <Title className="title--xl">the design stage</Title>
        <p className="lede">
          One page to approve the design from. Every preview below is the real prototype, running live. All of it is
          mock data: sample articles, scripted replies, and simulated B3 activity.
        </p>
      </header>

      <section className="wrap" aria-labelledby="s-prev">
        <Title as="h2" className="title--m">
          previews
        </Title>
        <div className="stage__pick" id="s-prev">
          <div className="seg" role="group" aria-label="Screen">
            {SCREENS.map((s) => (
              <button key={s.path} aria-pressed={s === screen} onClick={() => setScreen(s)}>
                {s.label}
              </button>
            ))}
          </div>
          <label>
            Viewing as{' '}
            <select value={as} onChange={(e) => setAs(e.target.value)}>
              {PERSONAS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="frames">
          <Frame src={src} w={1440} h={900} label="Desktop, 1440 wide" />
          <Frame src={src} w={390} h={780} label="Phone, 390 wide" />
          <Frame src={`${src}&embed=rock`} w={1280} h={800} label="Embedded in Rock (a stand-in for Rock’s shell)">
            <div className="rock">
              <div className="rock__top">
                <i />
                <b />
                <em />
              </div>
              <div className="rock__rail">
                <i />
                <i />
                <i />
                <i />
                <i />
              </div>
              <iframe src={`${src}&embed=rock`} title="Embedded in Rock" loading="lazy" />
            </div>
          </Frame>
        </div>
      </section>

      <section className="wrap" aria-labelledby="s-b3">
        <Title as="h2" className="title--m">
          B3’s twelve behaviours
        </Title>
        <p className="lede">
          Astra’s character, unmodified. Work poses come only from the activity stream and always carry a caption and a
          moving stripe. Local poses are company, and are never captioned or announced.
        </p>
        <ul className="poses" id="s-b3">
          {POSES.map((p) => (
            <li key={p.pose}>
              <B3 context={`stage:${p.pose}`} pose={p.pose} />
              <div>
                <strong>{p.name}</strong>
                <span className="tag">{p.from}</span>
                <p>{p.when}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="wrap" aria-labelledby="s-motion">
        <Title as="h2" className="title--m">
          how it moves
        </Title>
        <p className="lede">
          The interface moves like print: quietly, with no bounce and no section entrances. B3 is where the life is.
          With reduced motion on, state changes stay and travel goes.
        </p>
        <div className="demos" id="s-motion">
          <div className="demo">
            <div className="demo__stage demo__stage--col">
              <Stripe>B3 drafted this</Stripe>
              <Stripe live>B3 is checking a source</Stripe>
            </div>
            <p>
              <strong>The pajama stripe.</strong> Still means B3 made it. Moving means B3 is working right now.
            </p>
          </div>
          <Replay label="the title">
            {(k) => (
              <Title key={k} as="h2" className="title--m register">
                Basecamp 101
              </Title>
            )}
          </Replay>
          <Replay label="the wash">
            {(k) => (
              <dl className="fields fields--demo">
                <div className="field" data-fresh key={k}>
                  <dt>Severity</dt>
                  <dd>S2: a workaround is available</dd>
                </div>
              </dl>
            )}
          </Replay>
          <Replay label="the stamp">{(k) => <Seal key={k} size={72} stamped />}</Replay>
          <div className="demo">
            <div className="demo__stage demo__stage--col" data-back={back || undefined}>
              <p className="demo__behind">The conversation, while you decide.</p>
              <button className="btn btn--go btn--s" onClick={() => setBack(!back)}>
                {back ? 'keep editing' : 'submit to Basecamp'}
              </button>
            </div>
            <p>
              <strong>Stepping back.</strong> While a request is being confirmed, everything else recedes.
            </p>
          </div>
        </div>
      </section>

      <section className="wrap" aria-labelledby="s-colour">
        <Title as="h2" className="title--m">
          each colour has one job
        </Title>
        <ul className="swatches" id="s-colour">
          {COLOURS.map((c) => (
            <li key={c.name}>
              <span className="swatch" style={{ background: `var(--${c.v})` }} />
              <strong>{c.name}</strong>
              <code>{c.hex}</code>
              <p>{c.job}</p>
            </li>
          ))}
          <li>
            <span className="swatch swatch--seal">
              <Seal size={44} />
            </span>
            <strong>The ink seal</strong>
            <code>one mark</code>
            <p>A person reviewed this. It is used nowhere else.</p>
          </li>
        </ul>
      </section>

      <section className="wrap" aria-labelledby="s-type">
        <Title as="h2" className="title--m">
          two typefaces
        </Title>
        <div className="specimens" id="s-type">
          <div>
            <p className="hero">don’t know? ask.</p>
            <p className="quiet">Favorvetica Bold. Titles only: lowercase, ending in a period.</p>
          </div>
          <div>
            <p className="reading-sample">
              A request is a piece of work you ask Tech for. It lives in Basecamp as a to-do, and that to-do is the
              request.
            </p>
            <p className="quiet">Favor Sans. Everything else: reading, labels, buttons, and data.</p>
          </div>
        </div>
      </section>

      <section className="wrap stage__last" aria-labelledby="s-real">
        <Title as="h2" className="title--m">
          what is real here
        </Title>
        <dl className="legend" id="s-real">
          <div>
            <dt>Real</dt>
            <dd>B3’s artwork and component, Favor’s colours and typefaces, the layouts, states, copy, and motion.</dd>
          </div>
          <div>
            <dt>Mocked</dt>
            <dd>
              Sign-in, every article, every person, B3’s replies, Basecamp filing, publishing, and B3’s activity. No
              model is called and no service is contacted.
            </dd>
          </div>
          <div>
            <dt>Proposed</dt>
            <dd>
              The three visibility tiers, the flag, correct, review, and publish path, and how B3 is credited. These
              need a decision before they are built.
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
