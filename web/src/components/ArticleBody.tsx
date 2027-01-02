// The article renderer: one component per block in the vocabulary, and nothing else. An article
// is data. Nothing here sets markup from a string, and a block the registry does not know, or
// that fails its check, is replaced by a plain notice instead of being guessed at.
// The contract is in services/content.ts and docs/design/content-rendering.md.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, navigate } from '../app/router';
import type { Block, CalloutTone, Figure, Item, RequestKind, Source } from '../data/types';
import * as api from '../api/client';
import { REQUEST_OPENER } from '../services/ask';
import { fmtSize } from '../services/attachments';
import { blockProblem, plain, safeHref } from '../services/content';
import { actions, usePersonal, useViewer } from '../store/store';
import { BasecampMark, Icon, Inline, SourcesShown } from './ui';
import { OwnAIButton } from './OwnAI';

export { diffLines, fromText, plainLines, toText } from '../services/content';

/** Lowercase words joined by hyphens, accents dropped first, as the service makes section ids. */
export const anchor = (text: string) =>
  text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Ids for a list of names on one page (trouble symptoms, glossary terms). A name with no Latin
 * letters or digits still gets an id, and a repeated name gets its own, so every link lands.
 */
export function uniqueAnchors(names: readonly string[], fallback: string): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const base = anchor(name) || fallback;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}-${count}`;
  });
}
/** A heading's section anchor: the id the service gave it when it was published, kept when reworded. */
export const headingId = (b: { text: string; id?: string }) => b.id ?? anchor(b.text);

/**
 * Ids the article page gives its own parts. The service keeps new headings off them
 * (`PAGE_ANCHORS` in src/domain/idk/blocks.ts); the two lists are the same.
 */
export const PAGE_ANCHORS = ['changes', 'useful', 'src', 'toc', 'rel', 'shelf'] as const;

/**
 * The anchors of every troubleshooting entry, by block position. One pass over the whole article,
 * so an entry never takes an id a heading, another entry or the page itself already has: the
 * address would otherwise jump to whichever came first.
 */
export function troubleAnchors(blocks: readonly Block[]): (string[] | undefined)[] {
  const taken = new Set<string>(PAGE_ANCHORS);
  for (const b of blocks) if (b.t === 'h2' || b.t === 'h3' || b.t === 'h4') taken.add(headingId(b));
  return blocks.map((b) => {
    if (b.t !== 'trouble') return undefined;
    return b.items.map((x) => {
      const base = anchor(x.symptom) || 'issue';
      let id = base;
      for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
      taken.add(id);
      return id;
    });
  });
}

/**
 * The words of the section a reader stopped at. Reading history keeps the heading's anchor, not
 * its words: they come from the article when its text is held, and otherwise from the anchor
 * itself ("first-steps" reads "First steps").
 */
export function sectionName(blocks: readonly Block[], key: string): string {
  const heading = blocks.find((b) => (b.t === 'h2' || b.t === 'h3') && headingId(b) === key);
  if (heading && 'text' in heading && typeof heading.text === 'string') return plain(heading.text).replace(/[.?!]$/, '');
  const words = key.replace(/-/g, ' ').trim();
  return words ? `${words[0]?.toUpperCase() ?? ''}${words.slice(1)}` : key;
}

interface Props {
  blocks: Block[];
  sources?: Source[];
  /**
   * When given, each heading carries "Copy link". It is handed the heading's id and returns the
   * address to share: the article, at that section, for anyone who may read it.
   */
  share?: (sectionId: string) => string;
  /** The article's slug, which the reader's ticks on its checklists are kept under. */
  article?: string;
  /** A preview, not the published article: checklists and request buttons do nothing. */
  inert?: boolean;
}

const T = ({ text }: { text: string }) => <Inline text={text} cites />;

function Items({ items, ordered }: { items: Item[]; ordered?: boolean }) {
  const List = ordered ? 'ol' : 'ul';
  return (
    <List>
      {items.map((item, i) =>
        typeof item === 'string' ? (
          <li key={i}>
            <T text={item} />
          </li>
        ) : (
          <li key={i}>
            <T text={item.text} />
            <ul>
              {item.items.map((x, j) => (
                <li key={j}>
                  <T text={x} />
                </li>
              ))}
            </ul>
          </li>
        ),
      )}
    </List>
  );
}

const TONE: Record<CalloutTone, { word: string; icon: string }> = {
  note: { word: 'Note', icon: 'info' },
  tip: { word: 'Tip', icon: 'bulb' },
  important: { word: 'Important', icon: 'bang' },
  warning: { word: 'Warning', icon: 'alert' },
};

function Callout({ tone, title, text }: { tone: CalloutTone; title?: string; text: string }) {
  // The tone is always said in words. Colour and weight only repeat it.
  return (
    <aside className="ab-callout" data-tone={tone} aria-label={TONE[tone].word}>
      <Icon name={TONE[tone].icon} size={20} />
      <div>
        <p className="ab-callout__title">
          <span className={title ? undefined : 'ab-callout__word'}>{TONE[tone].word}</span>
          {title && title.toLowerCase() !== TONE[tone].word.toLowerCase() && <strong>{title}</strong>}
        </p>
        <p>
          <T text={text} />
        </p>
      </div>
    </aside>
  );
}

/** A picture with numbered marks. The numbers on the picture match the list under it. */
function Fig({ figure, compact }: { figure: Figure; compact?: boolean }) {
  const marks = figure.marks ?? [];
  return (
    <figure className="ab-figure" data-compact={compact || undefined}>
      <div className="ab-figure__frame" role="img" aria-label={figure.alt}>
        {/* An approved asset, by id, from the service. Never an address the article carries. */}
        <img className="drawing" src={api.assetUrl(figure.asset)} alt="" loading="lazy" decoding="async" />
        {marks.map((m, i) => (
          <span key={i} className="ab-figure__mark" data-side={m.side ?? 'e'} style={{ left: `${m.x}%`, top: `${m.y}%` }} aria-hidden="true">
            {i + 1}
          </span>
        ))}
      </div>
      {
        <figcaption>
          <span className="ab-figure__cap">
            {figure.caption}
          </span>
          {marks.length > 0 && (
            <ol className="ab-figure__key">
              {marks.map((m, i) => (
                <li key={i}>
                  <span className="ab-num" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span>
                    <span className="sr">Mark {i + 1}: </span>
                    {m.text}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </figcaption>
      }
    </figure>
  );
}

function Checklist({ id, article, title, items, inert }: { id: string; article?: string; title?: string; items: string[]; inert?: boolean }) {
  const viewer = useViewer();
  const ticks = (article ? usePersonal().ticks[article]?.[id] : undefined) ?? [];
  const done = items.filter((_, i) => ticks.includes(i)).length;
  return (
    <div className="ab-check" role="group" aria-label={title ?? 'Checklist'}>
      <div className="ab-check__head">
        <strong>{title ?? 'Checklist'}</strong>
        <span className="ab-check__count" role="status">
          {done} of {items.length} done
        </span>
      </div>
      <ul>
        {items.map((item, i) => (
          <li key={i}>
            <label>
              <input type="checkbox" checked={ticks.includes(i)} disabled={inert} onChange={() => article && actions.tick(viewer.id, article, id, i)} />
              <span>
                <T text={item} />
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p className="ab-check__foot">Your ticks are saved for you alone.</p>
    </div>
  );
}

const REQUEST_NAME: Record<RequestKind, string> = {
  issue: 'report an issue',
  feature: 'request a feature',
  form: 'request a form',
  email: 'request an email',
  app: 'request an app',
};

function RequestBlock({ kind, text, inert }: { kind: RequestKind; text: string; inert?: boolean }) {
  const viewer = useViewer();
  // Filing is its own permission. Someone without it is told where requests go, not shown a button that fails.
  return (
    <aside className="ab-request" aria-label="Start a request">
      <span className="req__logo">
        <BasecampMark size={16} />
      </span>
      <p>
        <T text={viewer.idkRock ? text : 'Connect your Basecamp account to start a request.'} />
        {viewer.idkRock && !inert && (
          <>
            {' '}
            <OwnAIButton label="Or use your own AI." />
          </>
        )}
      </p>
      <button className="btn btn--ink" disabled={inert || !viewer.idkRock}
        onClick={() => navigate(`/?start=${kind}`)} title={REQUEST_OPENER[kind].text}>
        {REQUEST_NAME[kind]}
      </button>
    </aside>
  );
}

// The article contract uses the existing code block for both snippets and copyable plain text.
const PLAIN_LANGUAGES = new Set(['text', 'txt', 'plain', 'plaintext', 'plain text', 'plain-text', 'email', 'template']);

function CopyableBlock({ lang, label, text }: Extract<Block, { t: 'code' }>) {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const feedback = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(feedback.current), []);

  const language = lang.trim();
  const isText = PLAIN_LANGUAGES.has(language.toLowerCase());
  const title = label ?? (isText ? 'Text' : 'Code');
  const titleId = useId();

  async function copy() {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = false;
    }
    clearTimeout(feedback.current);
    setCopied(ok ? 'yes' : 'no');
    feedback.current = setTimeout(() => setCopied(null), ok ? 1800 : 4000);
  }

  return (
    <figure className="ab-code">
      <figcaption>
        <span id={titleId} className="ab-code__title">
          {title}
          {!isText && <span className="ab-code__lang">{language}</span>}
        </span>
        <button type="button" className="btn btn--line btn--s ab-code__copy" aria-describedby={titleId} onClick={() => void copy()}>
          <Icon name={copied === 'yes' ? 'check' : 'copy'} size={16} />
          {copied === 'yes' ? 'copied' : 'copy'}
        </button>
      </figcaption>
      {/* React renders the source literally. The clipboard always receives that same string. */}
      {isText ? <div className="ab-code__text">{text}</div> : (
        <pre tabIndex={0} aria-label={title}><code>{text}</code></pre>
      )}
      <p className={copied === 'no' ? 'ab-code__status' : 'sr'} role="status">
        {copied === 'yes' ? 'Copied' : copied === 'no' ? 'Couldn’t copy. Select the text to copy it.' : ''}
      </p>
    </figure>
  );
}

function Downloads({ items }: { items: Extract<Block, { t: 'downloads' }>['items'] }) {
  return (
    <ul className="ab-files">
      {items.map((f, n) => (
        <li key={n}>
          <Icon name="doc" size={22} />
          <span className="ab-files__text">
            <strong>{f.name}</strong>
            <span>
              {f.format}, {fmtSize(f.size)}
              {f.note ? `. ${f.note}.` : ''}
            </span>
          </span>
          <a className="btn btn--line btn--s" href={api.assetUrl(f.asset)} download={f.name}>
            <Icon name="download" size={16} /> download
          </a>
        </li>
      ))}
    </ul>
  );
}

function Campus({ standard, campuses }: Extract<Block, { t: 'campus' }>) {
  const mine = usePersonal().campus;
  // Your own campus is read first, if you have said which it is.
  const ordered = [...campuses].sort((a, b) => Number(b.name === mine) - Number(a.name === mine));
  return (
    <dl className="ab-campus">
      <div className="ab-campus__std">
        <dt>
          <Icon name="check" size={18} /> Everywhere
        </dt>
        <dd>
          <T text={standard} />
        </dd>
      </div>
      {ordered.map((c) => (
        <div key={c.name} data-mine={c.name === mine || undefined}>
          <dt>
            <Icon name="pin" size={18} /> {c.name}
            {c.name === mine && <span className="tag">Your campus</span>}
          </dt>
          <dd>
            <T text={c.text} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** What stands in for a block that cannot be shown. It says so plainly, and never shows the raw data. */
function Unsupported({ why }: { why: string }) {
  return (
    <aside className="ab-unknown" role="note">
      <Icon name="info" size={20} />
      <p>
        <strong>A part of this article could not be shown.</strong> It {why}.
      </p>
    </aside>
  );
}

/**
 * Copies the address of one section. It says what happened in words, and if the browser will not
 * let a page copy, it puts the address in the address bar and says so, which is still a way out.
 */
function CopyLink({ to, section }: { to: string; section: string }) {
  const [said, setSaid] = useState<'copied' | 'bar' | null>(null);
  const copy = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(to);
      ok = true;
    } catch {
      const at = to.indexOf('#');
      if (at >= 0) history.replaceState(history.state, '', `${location.pathname}${location.search}${to.slice(at)}`);
    }
    setSaid(ok ? 'copied' : 'bar');
    setTimeout(() => setSaid(null), 2400);
  };
  return (
    <button className="hlink" data-said={said ?? undefined} onClick={copy} aria-label={`Copy link to “${section}”`}>
      <Icon name={said === 'copied' ? 'check' : 'link'} size={16} />
      <span aria-hidden="true">{said === 'copied' ? 'Link copied' : said === 'bar' ? 'Link is in the address bar' : 'Copy link'}</span>
      <span className="sr" role="status">
        {said === 'copied' ? 'Link copied' : said === 'bar' ? 'Could not copy. The link is in the address bar.' : ''}
      </span>
    </button>
  );
}

export function ArticleBody({ blocks, sources = [], share, article, inert }: Props) {
  const ctx = { sources };
  const issues = troubleAnchors(blocks);
  return (
    // A preview (inert) shows no source list, so its citation numbers link nowhere.
    <SourcesShown.Provider value={!inert}>
      {blocks.map((b, i): ReactNode => {
        // Checked again on the way out. The store is not the boundary.
        const problem = blockProblem(b, ctx);
        if (problem) return <Unsupported key={i} why={problem} />;
        switch (b.t) {
          case 'h2':
            return (
              <h2 key={i} id={headingId(b)} data-section={plain(b.text)} data-anchor={headingId(b)}>
                <span><T text={b.text} />{/[.?!]$/.test(plain(b.text)) ? '' : '.'}</span>
                {share && <CopyLink to={share(headingId(b))} section={plain(b.text)} />}
              </h2>
            );
          case 'h3':
            return (
              <h3 key={i} id={headingId(b)} data-sub={plain(b.text)}>
                <span><T text={b.text} /></span>
                {share && <CopyLink to={share(headingId(b))} section={plain(b.text)} />}
              </h3>
            );
          case 'h4':
            return <h4 key={i}><T text={b.text} /></h4>;
          case 'lead':
            return (
              <p key={i} className="ab-lead">
                <T text={b.text} />
              </p>
            );
          case 'p':
            return (
              <p key={i}>
                <T text={b.text} />
              </p>
            );
          case 'ul':
            return <Items key={i} items={b.items} />;
          case 'ol':
            return <Items key={i} items={b.items} ordered />;
          case 'answer':
            return (
              <p key={i} className="ab-answer">
                <span className="sr">The short answer: </span>
                <T text={b.text} />
              </p>
            );
          case 'note':
            return <Callout key={i} tone="note" text={b.text} />;
          case 'callout':
            return <Callout key={i} tone={b.tone} title={b.title} text={b.text} />;
          case 'quote': {
            const source = sources[b.source - 1];
            return (
              <figure key={i} className="ab-quote">
                <blockquote>
                  <p>
                    <T text={b.text} />
                  </p>
                </blockquote>
                <figcaption>
                  From {inert ? source?.title : <a href={`#source-${b.source}`}>{source?.title}</a>}
                </figcaption>
              </figure>
            );
          }
          case 'prereqs':
            return (
              <div key={i} className="ab-prereqs">
                <p className="ab-label">{b.title ?? 'Have these ready'}</p>
                <ul>
                  {b.items.map((item, j) => (
                    <li key={j}>
                      <Icon name="check" size={18} />
                      <span>
                        <T text={item} />
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          case 'steps':
            return (
              <ol key={i} className="ab-steps">
                {b.items.map((s, j) => (
                  <li key={j}>
                    <span className="ab-num ab-num--l" aria-hidden="true">
                      {j + 1}
                    </span>
                    <div className="ab-steps__body">
                      <p className="ab-steps__title"><T text={s.title} /></p>
                      {s.text && (
                        <p>
                          <T text={s.text} />
                        </p>
                      )}
                      {s.figure && <Fig figure={s.figure} />}
                      {s.tip && (
                        <p className="ab-steps__tip">
                          <Icon name="bulb" size={18} />
                          <span>
                            <span className="sr">Tip: </span>
                            <T text={s.tip} />
                          </span>
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            );
          case 'checklist':
            return <Checklist key={i} id={b.id} article={article} title={b.title} items={b.items} inert={inert} />;
          case 'trouble': {
            const ids = issues[i] ?? [];
            return (
              <div key={i} className="ab-trouble">
                {b.items.map((x, j) => (
                  <section key={j} aria-labelledby={ids[j]}>
                    <div className="ab-trouble__row">
                      <span className="ab-label">You see</span>
                      <h3 id={ids[j]} data-sub={plain(x.symptom)}>
                        <T text={x.symptom} />
                      </h3>
                    </div>
                    <div className="ab-trouble__row">
                      <span className="ab-label">Usually</span>
                      <p>
                        <T text={x.cause} />
                      </p>
                    </div>
                    <div className="ab-trouble__row">
                      <span className="ab-label">Try</span>
                      <ol>
                        {x.fix.map((f, k) => (
                          <li key={k}>
                            <T text={f} />
                          </li>
                        ))}
                      </ol>
                    </div>
                  </section>
                ))}
              </div>
            );
          }
          case 'request':
            return <RequestBlock key={i} kind={b.kind} text={b.text} inert={inert} />;
          case 'facts':
            return (
              <dl key={i} className="ab-facts">
                {b.items.map((f, n) => (
                  <div key={n}>
                    <dt>{f.label}</dt>
                    <dd>{f.value}</dd>
                  </div>
                ))}
              </dl>
            );
          case 'table':
            return (
              <div key={i} className="tablewrap ab-table" tabIndex={0} role="group" aria-label={b.caption ?? 'Table'}>
                <table>
                  {b.caption && <caption>{b.caption}</caption>}
                  <thead>
                    <tr>
                      {b.head.map((h, n) => (
                        <th key={n} scope="col">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, r) => (
                      <tr key={r}>
                        {row.map((cell, c) =>
                          c === 0 ? (
                            <th key={c} scope="row">
                              <T text={cell} />
                            </th>
                          ) : (
                            <td key={c}>
                              <T text={cell} />
                            </td>
                          ),
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'compare':
            return (
              <div key={i} className="tablewrap ab-table ab-compare" tabIndex={0} role="group" aria-label={b.caption ?? 'Comparison'}>
                <table>
                  {b.caption && <caption>{b.caption}</caption>}
                  <thead>
                    <tr>
                      <td />
                      {b.options.map((o, c) => (
                        <th key={c} scope="col" data-pick={b.pick === c || undefined}>
                          {o}
                          {b.pick === c && <span className="tag">Usually best</span>}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, r) => (
                      <tr key={r}>
                        <th scope="row">{row.label}</th>
                        {row.values.map((v, c) => (
                          <td key={c} data-pick={b.pick === c || undefined}>
                            <T text={v} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'defs': {
            const ids = uniqueAnchors(b.items.map((d) => d.term), 'term');
            return (
              <dl key={i} className="ab-defs">
                {b.items.map((d, j) => (
                  <div key={j}>
                    <dt id={`term-${ids[j] ?? ''}`}><T text={d.term} /></dt>
                    <dd>
                      <T text={d.text} />
                    </dd>
                  </div>
                ))}
              </dl>
            );
          }
          case 'faq':
            return (
              <div key={i} className="ab-faq">
                {b.items.map((f, n) => (
                  <details key={n}>
                    <summary>
                      <span><T text={f.q} /></span>
                      <Icon name="down" size={20} />
                    </summary>
                    <p>
                      <T text={f.a} />
                    </p>
                  </details>
                ))}
              </div>
            );
          case 'timeline':
            return (
              <ol key={i} className="ab-timeline">
                {b.items.map((t, j) => (
                  <li key={j}>
                    <span className="ab-timeline__when">{t.when}</span>
                    <span className="ab-timeline__dot" aria-hidden="true" />
                    <span className="ab-timeline__what">
                      <strong>{t.title}</strong>
                      {t.text && (
                        <span>
                          <T text={t.text} />
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ol>
            );
          case 'campus':
            return <Campus key={i} {...b} />;
          case 'code':
            return <CopyableBlock key={i} {...b} />;
          case 'params':
            return (
              <dl key={i} className="ab-params">
                {b.items.map((p, n) => (
                  <div key={n}>
                    <dt>
                      <code>{p.name}</code>
                      <span className="tag">{p.type}</span>
                      {p.required && <span className="tag tag--ink">Always there</span>}
                    </dt>
                    <dd>
                      <T text={p.text} />
                    </dd>
                  </div>
                ))}
              </dl>
            );
          case 'figure':
            return <Fig key={i} figure={b} />;
          case 'gallery':
            return (
              <div key={i} className="ab-gallery" tabIndex={0} role="group" aria-label={`${b.items.length} pictures. Scroll sideways to see them all.`}>
                {b.items.map((f, j) => (
                  <Fig key={j} figure={f} compact />
                ))}
              </div>
            );
          case 'links':
            return (
              <nav key={i} className="ab-links" aria-label={b.title ?? 'Links'}>
                {b.title && <p className="ab-label">{b.title}</p>}
                <ul>
                  {b.items.map((l, n) => {
                    const href = safeHref(l.href);
                    if (!href) return null;
                    const inner = (
                      <>
                        <span>
                          <strong>{l.label}</strong>
                          {l.note && <span className="ab-links__note">{l.note}</span>}
                        </span>
                        <Icon name={href.kind === 'internal' ? 'chev' : 'out'} size={18} />
                      </>
                    );
                    return (
                      <li key={n}>
                        {href.kind === 'internal' ? (
                          <Link to={href.to}>{inner}</Link>
                        ) : (
                          <a href={href.to} target="_blank" rel="noopener noreferrer">
                            {inner}
                            <span className="sr"> (opens outside idk)</span>
                          </a>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </nav>
            );
          case 'downloads':
            return <Downloads key={i} items={b.items} />;
        }
      })}
    </SourcesShown.Provider>
  );
}

/** The outline of an article: its sections, and the headings inside each. For "On this page". */
export function outline(blocks: Block[]): { text: string; id: string; subs: { text: string; id: string }[] }[] {
  const out: { text: string; id: string; subs: { text: string; id: string }[] }[] = [];
  const issues = troubleAnchors(blocks);
  blocks.forEach((b, i) => {
    if (b.t === 'h2') out.push({ text: plain(b.text), id: headingId(b), subs: [] });
    else if (b.t === 'h3' && out.length) out.at(-1)!.subs.push({ text: plain(b.text), id: headingId(b) });
    else if (b.t === 'trouble' && out.length) {
      const ids = issues[i] ?? [];
      out.at(-1)!.subs.push(...b.items.map((x, j) => ({ text: plain(x.symptom), id: ids[j] ?? 'issue' })));
    }
  });
  return out;
}
