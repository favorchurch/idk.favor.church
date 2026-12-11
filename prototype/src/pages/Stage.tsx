// The design stage. Not part of the product: a single page for whoever is
// approving the design, with live previews, the motion language and the tokens.
import { useEffect, useRef, useState } from 'react';
import { Link } from '../app/router';
import { day } from '../data/articles';
import { ARTICLES } from '../data/catalog';
import { PERSONAS } from '../data/people';
import type { Attachment } from '../data/types';
import { B3 } from '../components/B3';
import { AttachmentChip } from '../components/Composer';
import { Provenance } from '../components/Provenance';
import { Dots, Seal, Stripe, Title } from '../components/ui';

const SCREENS: { path: string; label: string; as?: string }[] = [
  { path: '/', label: 'new conversation', as: 'staff' },
  { path: '/ask/c-form', label: 'a request in progress', as: 'staff' },
  { path: '/ask/c-issue', label: 'a filed request', as: 'staff' },
  { path: '/ask/c-question', label: 'a question', as: 'staff' },
  { path: '/ask/c-prayer', label: 'idk did not know: the offer to send it to B3', as: 'staff' },
  { path: '/ask/c-projector', label: 'idk did not know: sent to B3', as: 'staff' },
  { path: '/ask/c-tablet', label: 'B3 followed up, and a file expired', as: 'staff' },
  { path: '/knowledge', label: 'my knowledge' },
  { path: '/knowledge/explore', label: 'explore the knowledge base' },
  { path: '/knowledge/explore/rock', label: 'a category' },
  { path: '/knowledge/explore/communications/email', label: 'a section', as: 'staff' },
  { path: '/knowledge/index', label: 'every article, A to Z' },
  { path: '/knowledge/collections/first-week', label: 'a reading path', as: 'staff' },
  { path: '/knowledge/record', label: 'what changed' },
  { path: '/knowledge/sent', label: 'questions you sent to B3', as: 'staff' },
  { path: '/article-components', label: 'every article component' },
  { path: '/weekend-email', label: 'a procedure', as: 'staff' },
  { path: '/build-your-roster', label: 'a tutorial', as: 'captain' },
  { path: '/check-in-wont-start', label: 'a troubleshooting guide', as: 'captain' },
  { path: '/using-ai-at-favor', label: 'a policy' },
  { path: '/email-merge-fields', label: 'a reference', as: 'staff' },
  { path: '/first-30-days-captain', label: 'an onboarding guide', as: 'captain' },
  { path: '/email-cut-offs', label: 'an article waiting on a person', as: 'staff' },
  { path: '/you', label: 'what idk knows about you' },
  { path: '/knowledge/yours', label: 'your writing', as: 'writer' },
  { path: '/knowledge/needs-a-person', label: 'needs a person', as: 'owner' },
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
    <figure className="frame-fig">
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
  { pose: 'hatch', name: 'Hatch', from: 'local', when: 'Once per browser, the first time someone opens idk.' },
  { pose: 'hello', name: 'Hello', from: 'local', when: 'Once when you arrive, when you tap B3, and when you come back after it dozed.' },
  { pose: 'sleep', name: 'Sleeping', from: 'local', when: 'The page has been still for two minutes. Resting is not work.' },
  { pose: 'research', name: 'Research', from: 'researching', when: 'Looking through articles or sources.' },
  { pose: 'read', name: 'Reading', from: 'reading', when: 'Reading a source, a template, or your answer. Only from an event.' },
  { pose: 'think', name: 'Thinking', from: 'reasoning', when: 'Working out what kind of request or answer this is.' },
  { pose: 'type', name: 'Typing', from: 'drafting', when: 'A reply, a draft, or new article text is being written.' },
  { pose: 'write', name: 'Writing', from: 'revising', when: 'An article that exists is being revised.' },
  { pose: 'check', name: 'Fact-check', from: 'verifying', when: 'Checking a draft against its template, or an article against its sources.' },
  { pose: 'party', name: 'Celebrate', from: 'published', when: 'Only after a confirmed publication or a confirmed filing.' },
  { pose: 'confused', name: 'Unsure', from: 'uncertain', when: 'No answer exists, or B3 stopped for a person. Also the not-found page.' },
];

const COLOURS = [
  { name: 'Paper', hex: '#FEF1E8', v: 'paper', job: 'The ground of every page and of the sidebar.' },
  { name: 'Ink', hex: '#121411', v: 'ink', job: 'Text, rules, the everyday button, and where you are.' },
  { name: 'Yellow', hex: '#FFB42A', v: 'yellow', job: 'Asking. The new-conversation screen and button, and what you said.' },
  { name: 'Blue', hex: '#007FAE', v: 'blue', job: 'Knowledge. The library’s header. Links use its darker shade, #00647F.' },
  { name: 'Orange', hex: '#F45500', v: 'orange', job: 'The one action that commits: file a request, or publish.' },
  { name: 'Pajama mint', hex: '#A4D9BA', v: 'mint', job: 'B3’s knowledge work. Anything it wrote, checked, or is doing.' },
  { name: 'Jade', hex: '#70B7A1', v: 'jade', job: 'The other half of the pajama stripe.' },
];

const ATTS: Attachment[] = [
  { id: 's1', name: 'schedule-page.png', size: 482_000, kind: 'image', type: 'image/png', status: 'uploading', progress: 0.42 },
  { id: 's2', name: 'orientation-night-brief.pdf', size: 1_240_000, kind: 'file', type: 'application/pdf', status: 'processing', progress: 1 },
  { id: 's3', name: 'roster-export.csv', size: 38_000, kind: 'file', type: 'text/csv', status: 'ready', progress: 1 },
  { id: 's6', name: 'sent-three-days-ago.png', size: 212_000, kind: 'image', type: 'image/png', status: 'ready', progress: 1, keptUntil: day(27) },
  { id: 's7', name: 'tablet-cable.jpg', size: 880_000, kind: 'image', type: 'image/jpeg', status: 'expired', progress: 1, keptUntil: day(-11) },
  {
    id: 's4',
    name: 'sunday-recording.pdf',
    size: 48_000_000,
    kind: 'file',
    type: 'application/pdf',
    status: 'error',
    progress: 0,
    error: 'Too big at 45.8 MB. The limit is 10 MB.',
  },
  {
    id: 's5',
    name: 'flaky-upload.png',
    size: 310_000,
    kind: 'image',
    type: 'image/png',
    status: 'error',
    progress: 0.4,
    error: 'The upload stopped part-way. Try again.',
  },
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

const sample = (slug: string) => ARTICLES.find((a) => a.slug === slug)!;

export function StagePage() {
  const [screen, setScreen] = useState(SCREENS[0]!);
  const [as, setAs] = useState('staff');
  const [back, setBack] = useState(false);
  const join = screen.path.includes('?') ? '&' : '?';
  const src = (frame: string) => `${screen.path}${join}as=${as}&frame=${frame}&bare=1`;

  return (
    <div className="stage">
      <header className="wrap stage__head">
        <Link to="/" className="more">
          back to the prototype
        </Link>
        <Title className="title--xl">the design stage</Title>
        <p className="lede">
          One page to stamp the design from. Every preview below is the real prototype, running live. All of it is mock
          data: sample articles, scripted replies, synthetic signals, and simulated B3 activity.
        </p>
      </header>

      <section className="wrap" aria-labelledby="s-prev">
        <Title as="h2" className="title--m" id="s-prev">
          previews
        </Title>
        <div className="stage__pick">
          <div className="seg" role="group" aria-label="Screen">
            {SCREENS.map((s) => (
              <button
                key={s.path}
                aria-pressed={s === screen}
                onClick={() => {
                  setScreen(s);
                  if (s.as) setAs(s.as);
                }}
              >
                {s.label}
              </button>
            ))}
          </div>
          <label>
            Viewing as{' '}
            <select value={as} onChange={(e) => setAs(e.target.value)}>
              {PERSONAS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}, {p.role.toLowerCase()}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="quiet">
          The sample conversations belong to Sam Sample. Open one as anyone else and you get “idk that page”, the same as
          an address that does not exist.
        </p>
        <div className="frames">
          <Frame src={src('desktop')} w={1440} h={900} label="Desktop, 1440 wide" />
          <Frame src={src('phone')} w={390} h={780} label="Phone, 390 wide" />
          <Frame src={`${src('rock')}&embed=rock`} w={1280} h={800} label="Embedded in Rock (a stand-in for Rock’s shell)">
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
              <iframe src={`${src('rock')}&embed=rock`} title="Embedded in Rock" loading="lazy" />
            </div>
          </Frame>
        </div>
      </section>

      <section className="wrap" aria-labelledby="s-prov">
        <Title as="h2" className="title--m" id="s-prov">
          written, checked, stamped
        </Title>
        <p className="lede">
          Three claims, never merged. Who wrote this version. When B3 last checked it against its sources. Whether a
          person put their name on it. The seal is solid only for the version being read.
        </p>
        <div className="provs">
          <div>
            <h3 className="label">A person stamped this version</h3>
            <Provenance article={sample('basecamp-101')} />
          </div>
          <div>
            <h3 className="label">The stamp is on an earlier version</h3>
            <Provenance article={sample('first-week')} />
          </div>
          <div>
            <h3 className="label">Published by B3, never stamped</h3>
            <Provenance article={sample('which-request-template')} />
          </div>
        </div>
      </section>

      <section className="wrap" aria-labelledby="s-b3">
        <Title as="h2" className="title--m" id="s-b3">
          B3’s twelve behaviours
        </Title>
        <p className="lede">
          Astra’s character, unmodified. In the product B3 lives in one place, the lower-right corner. The first four are
          company and come from the page. The other eight are work, and come only from an authorized activity event.
        </p>
        <ul className="poses">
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
        <Title as="h2" className="title--m" id="s-motion">
          how it moves
        </Title>
        <p className="lede">
          The interface moves like print: quietly, with no bounce and no section entrances. B3 is where the life is. With
          reduced motion on, state changes stay and travel goes.
        </p>
        <div className="demos">
          <div className="demo">
            <div className="demo__stage demo__stage--col">
              <p className="working">
                <span className="working__mark" aria-hidden="true">
                  idk
                  <Dots />
                </span>
                Reading the Form request template
              </p>
            </div>
            <p>
              <strong>idk is working.</strong> The name with its periods filling in, and the step in words. This is the
              working indicator in a conversation.
            </p>
          </div>
          <div className="demo">
            <div className="demo__stage demo__stage--col">
              <Stripe>B3 wrote this</Stripe>
              <Stripe live>B3 is checking a source</Stripe>
            </div>
            <p>
              <strong>The pajama stripe.</strong> Still means B3 wrote or checked it. Moving means B3 is working right now.
            </p>
          </div>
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
          <div className="demo">
            <div className="demo__stage" data-back={back || undefined}>
              <p className="demo__behind">Your conversation, the sidebar, and everything else on the page.</p>
            </div>
            <button className="btn btn--line btn--s" onClick={() => setBack(!back)} aria-pressed={back}>
              {back ? 'come back' : 'step back'}
            </button>
          </div>
          <Replay label="the stamp">{(k) => <Seal key={k} size={72} stamped />}</Replay>
          <div className="demo">
            <div className="demo__stage">
              <div className="msg__text" data-streaming>
                <p>That sounds like something live that isn’t working right</p>
              </div>
            </div>
            <p>
              <strong>A reply arriving.</strong> Words stream in behind an ink period.
            </p>
          </div>
        </div>
      </section>

      <section className="wrap" aria-labelledby="s-att">
        <Title as="h2" className="title--m" id="s-att">
          a file, in every state
        </Title>
        <p className="lede">
          Uploading, being checked, ready, and two ways it can go wrong. An error says what happened and what to do. A
          message cannot be sent while a file is still attaching or has failed. A file you sent says how long it is kept.
          After 30 days it is deleted, and the conversation keeps its name and says so.
        </p>
        <ul className="atts atts--demo">
          {ATTS.map((a) => (
            <AttachmentChip key={a.id} a={a} onRemove={() => {}} onRetry={() => {}} />
          ))}
        </ul>
      </section>

      <section className="wrap" aria-labelledby="s-colour">
        <Title as="h2" className="title--m" id="s-colour">
          each colour has one job
        </Title>
        <ul className="swatches">
          {COLOURS.map((c) => (
            <li key={c.v}>
              <span className="swatch" style={{ background: `var(--${c.v})` }} />
              <strong>{c.name}</strong>
              <code>{c.hex}</code>
              <p>{c.job}</p>
            </li>
          ))}
          <li>
            <span className="swatch swatch--seal">
              <Seal size={56} />
            </span>
            <strong>The ink seal</strong>
            <code>one meaning</code>
            <p>A person stamped this version. Optional, and never a condition of publishing.</p>
          </li>
        </ul>
      </section>

      <section className="wrap" aria-labelledby="s-type">
        <Title as="h2" className="title--m" id="s-type">
          type
        </Title>
        <div className="specimens">
          <div>
            <p className="hero">idk.</p>
            <p className="quiet">Favorvetica Bold. Titles only: lowercase, ending in a period.</p>
          </div>
          <div>
            <p style={{ fontSize: '1.5rem', fontWeight: 700 }}>Favor Sans, for things you operate.</p>
            <p className="quiet">Buttons, labels, the sidebar, tables. Sentence case, never tracked out.</p>
          </div>
          <div>
            <p className="reading-sample">
              Helvetica Neue, for things you read. Articles, what you said, and what idk said back.
            </p>
            <p className="quiet">1.125rem on a 1.65 line, 68 characters at most.</p>
          </div>
        </div>
      </section>

      <section className="wrap" aria-labelledby="s-mock">
        <Title as="h2" className="title--m" id="s-mock">
          what is real here
        </Title>
        <dl className="legend">
          <div>
            <dt>Real</dt>
            <dd>B3’s artwork and component, Favor’s colours and typefaces, the layouts, the states, the words, the motion.</dd>
          </div>
          <div>
            <dt>Mock</dt>
            <dd>
              Sign-in, every person, every article, every signal, idk’s replies, uploads, filing to Basecamp, B3’s checks,
              publishing, and stamping. No model is called, no file leaves the browser, and nothing is filed or published.
            </dd>
          </div>
          <div>
            <dt>Proposed</dt>
            <dd>
              What B3 may publish on its own and what it must escalate, the Rock signals behind suggestions, attachment
              limits, and how long anything is kept. Each is written up for Opus and none is decided.
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
