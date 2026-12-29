import { createContext, Fragment, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from '../app/router';
import { person } from '../data/people';
import { parseInline, safeHref } from '../services/content';

const PATHS: Record<string, ReactNode> = {
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  ask: <path d="M6.500 5h11A1.500 1.500 0 0 1 19 6.500v8a1.500 1.500 0 0 1-1.500 1.500H11.500L7.500 19.500V16h-1A1.500 1.500 0 0 1 5 14.500v-8A1.500 1.500 0 0 1 6.500 5Z" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  out: <path d="M14 5h5v5M19 5l-8 8M11 7H7a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-4" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  edit: (
    <>
      <path d="M4.5 19.5h3.6L19 8.6a2.1 2.1 0 0 0-3-3L5.1 16.5l-.6 3Z" />
      <path d="M14.3 7.300l3 3" />
    </>
  ),
  flag: <path d="M6 21V4M6 5h11l-2 4 2 4H6" />,
  chev: <path d="M9 6l6 6-6 6" />,
  down: <path d="M6 9l6 6 6-6" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  pause: <path d="M9 6v12M15 6v12" />,
  play: <path d="M8 5.500v13l10-6.500-10-6.500Z" />,
  stop: <rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none" />,
  retry: <path d="M19 12a7 7 0 1 1-2.050-4.950M19 5v4.500h-4.500" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.500V12l3 2" />
    </>
  ),
  doc: (
    <>
      <path d="M7 3.500h7l4 4V19a1.500 1.500 0 0 1-1.500 1.500h-9.500A1.500 1.500 0 0 1 5.500 19V5A1.500 1.500 0 0 1 7 3.500Z" />
      <path d="M14 3.500V8h4M9 12.500h6M9 16h4" />
    </>
  ),
  image: (
    <>
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.500" />
      <path d="M5 17l4.500-4.500 3.500 3.500 2.500-2.500L20 17" />
    </>
  ),
  clip: <path d="M19.500 11.500l-7.800 7.800a4.500 4.500 0 0 1-6.400-6.400l8.200-8.200a3 3 0 0 1 4.300 4.300l-8.200 8.100a1.500 1.500 0 0 1-2.100-2.100l7.500-7.500" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2.500" />
      <path d="M15 9V6.500A2.500 2.500 0 0 0 12.500 4h-6A2.500 2.500 0 0 0 4 6.500v6A2.500 2.500 0 0 0 6.500 15H9" />
    </>
  ),
  star: <path d="M12 4.200l2.400 4.900 5.400.8-3.900 3.800.9 5.400-4.800-2.600-4.800 2.600.9-5.400-3.900-3.800 5.400-.8L12 4.200Z" />,
  link: (
    <>
      <path d="M10 14a4 4 0 0 0 5.660 0l3-3a4 4 0 0 0-5.660-5.660l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.660 0l-3 3a4 4 0 0 0 5.660 5.660l1-1" />
    </>
  ),
  trash: <path d="M5 7h14M10 7V4.500h4V7M7 7l.8 12a1.500 1.500 0 0 0 1.500 1.400h5.400a1.500 1.500 0 0 0 1.500-1.400L17 7M10 11v6M14 11v6" />,
  more: (
    <>
      <circle cx="6" cy="12" r="1.200" fill="currentColor" />
      <circle cx="12" cy="12" r="1.200" fill="currentColor" />
      <circle cx="18" cy="12" r="1.200" fill="currentColor" />
    </>
  ),
  sidebar: (
    <>
      <rect x="4" y="5" width="16" height="14" rx="2.500" />
      <path d="M9.500 5v14" />
    </>
  ),
  book: <path d="M12 6.500c-1.800-1.300-4.200-1.800-7-1.500v13c2.800-.3 5.200.2 7 1.500m0-13c1.800-1.300 4.200-1.800 7-1.500v13c-2.800-.3-5.200.2-7 1.500m0-13v13" />,
  info: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 11v5M12 8v.500" />
    </>
  ),
  sliders: <path d="M5 7h9M18 7h1M5 12h2M11 12h8M5 17h7M16 17h3M14 5v4M7 10v4M12 15v4" />,
  user: (
    <>
      <circle cx="12" cy="9" r="3.500" />
      <path d="M5 19.500c1.200-3 3.800-4.500 7-4.500s5.800 1.500 7 4.500" />
    </>
  ),
  leave: <path d="M14 4.500h3.500A1.500 1.500 0 0 1 19 6v12a1.500 1.500 0 0 1-1.500 1.500H14M10 8l-4 4 4 4M6 12h9" />,
  bulb: <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.800 10.650c.700.600 1.100 1.350 1.300 2.350h5c.200-1 .600-1.750 1.300-2.350A6 6 0 0 0 12 3Z" />,
  alert: (
    <>
      <path d="M12 4 2.800 19.500h18.400L12 4Z" />
      <path d="M12 10v4.500M12 17v.500" />
    </>
  ),
  bang: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.500V13M12 16v.500" />
    </>
  ),
  download: <path d="M12 4v11M7 10.500l5 5 5-5M5 19.500h14" />,
  pin: (
    <>
      <path d="M12 21s6.500-5.800 6.500-11a6.500 6.500 0 0 0-13 0c0 5.200 6.500 11 6.500 11Z" />
      <circle cx="12" cy="10" r="2.300" />
    </>
  ),
  list: <path d="M9 7h10M9 12h10M9 17h10M5 7h.500M5 12h.500M5 17h.500" />,
  history: (
    <>
      <path d="M4.500 12a7.500 7.500 0 1 0 2.300-5.400M4.500 5v4h4" />
      <path d="M12 8v4.500l2.800 1.700" />
    </>
  ),
  send: <path d="M20 4 3.500 10.500l6.500 3 3 6.500L20 4ZM10 13.500 20 4" />,
  back: <path d="M15 6l-6 6 6 6" />,
  compass: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="m15 9-1.800 4.200L9 15l1.800-4.200L15 9Z" />
    </>
  ),
  folder: <path d="M4 7.500A1.500 1.500 0 0 1 5.500 6h4l2 2.500h7A1.500 1.500 0 0 1 20 10v7.500a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 17.500v-10Z" />,
  lock: (
    <>
      <rect x="6" y="11" width="12" height="9" rx="2" />
      <path d="M8.500 11V8.500a3.500 3.500 0 0 1 7 0V11" />
    </>
  ),
  hand: <path d="M8 13V6.500a1.500 1.500 0 0 1 3 0V11m0-5.500a1.500 1.500 0 0 1 3 0V11m0-4a1.500 1.500 0 0 1 3 0v7.500a6 6 0 0 1-6 6h-.500a6 6 0 0 1-5.200-3L4 15.500a1.500 1.500 0 0 1 2.600-1.500L8 16" />,
};

export function Icon({ name, size = 20, fill = false }: { name: keyof typeof PATHS | string; size?: number; fill?: boolean }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}

/** Basecamp's mark, as used on the existing Ask Rock page. */
export function BasecampMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12.6516 22.453c-4.0328 0-7.575-1.5542-10.244-4.4946a1.11 1.11 0 0 1-.219-1.1338c.7008-1.8884 2.5935-6.2808 5.0205-6.2948h.0125c1.219 0 2.1312.9655 2.8648 1.7412.2192.2324.555.5875.7818.7611.5656-.5587 1.6775-2.4158 2.5422-4.2779.259-.5567.9203-.7985 1.4765-.5402.557.2584.7988.919.5404 1.4762-2.6217 5.6503-4.019 5.6503-4.478 5.6503-1.022 0-1.7628-.7843-2.4791-1.5422-.3208-.339-.9878-1.045-1.2482-1.045h-.0004c-.5665.095-1.8085 2.0531-2.6966 4.2034 2.1925 2.1722 4.9232 3.2726 8.1266 3.2726 4.3955 0 7.683-1.1964 9.0996-3.2953-.4888-5.585-3.5642-13.1634-9.0996-13.1634-4.6855 0-8.2152 3.264-10.4915 9.7007-.205.579-.8416.8828-1.4187.6776-.5789-.2047-.882-.8398-.6776-1.4185 2.624-7.421 6.859-11.1833 12.5878-11.1833 7.4826 0 10.9304 9.5613 11.3458 15.588a1.1154 1.1154 0 0 1-.1456.6314c-1.7407 3.0221-5.7182 4.6864-11.2002 4.6864Z" />
    </svg>
  );
}

/**
 * The pajama stripe: the mark for B3's knowledge work. Still means B3 wrote, checked or keeps
 * this. `live` drifts the stripe and is used only while that work is really happening.
 */
export function Stripe({ live = false, children }: { live?: boolean; children?: ReactNode }) {
  return (
    <span className="b3tag" data-live={live || undefined}>
      <span className="b3tag__swatch" aria-hidden="true" />
      {children ?? 'B3'}
    </span>
  );
}

/**
 * The ink seal means one thing: a person put their name on this version. `hollow` is the same
 * shape in outline, for a stamp that was given to an earlier version.
 */
export function Seal({ size = 56, stamped = false, hollow = false }: { size?: number; stamped?: boolean; hollow?: boolean }) {
  // Scalloped circle, twelve lobes, drawn to match Favor's "Scalloped Circle" motif.
  const lobes = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    return <circle key={i} cx={50 + Math.cos(a) * 34} cy={50 + Math.sin(a) * 34} r="13.5" />;
  });
  return (
    <svg
      className="seal"
      data-stamped={stamped || undefined}
      data-hollow={hollow || undefined}
      width={size}
      height={size}
      viewBox="0 0 100 100"
      aria-hidden="true"
    >
      <g fill="currentColor">
        {lobes}
        <circle cx="50" cy="50" r="36" />
      </g>
      {hollow && (
        <g fill="var(--seal-ground, var(--paper))">
          {Array.from({ length: 12 }, (_, i) => {
            const a = (i / 12) * Math.PI * 2;
            return <circle key={i} cx={50 + Math.cos(a) * 34} cy={50 + Math.sin(a) * 34} r="9.5" />;
          })}
          <circle cx="50" cy="50" r="34" />
        </g>
      )}
      <path
        d="M33 51l11.500 11.500L68 39"
        fill="none"
        stroke={hollow ? 'currentColor' : 'var(--seal-ground, var(--paper))'}
        strokeWidth={hollow ? 6 : 8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Byline({ id }: { id: string }) {
  const p = person(id);
  return p.isBot ? <Stripe>B3</Stripe> : <span className="byline">{p.name}</span>;
}

/** Three ink periods that fill in one at a time: idk is working. Decorative; the words beside it say what on. */
export function Dots() {
  return (
    <span className="dots" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

/** A person's initial in a ring. Decorative: the name is always beside it. */
export function Avatar({ name }: { name: string }) {
  return (
    <span className="avatar" aria-hidden="true">
      {name.slice(0, 1)}
    </span>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The person's own calendar day: a full timestamp is turned into local time; a bare date is kept. */
function localDay(iso: string): string {
  if (iso.length <= 10) return iso;
  const at = new Date(iso);
  return new Date(at.getTime() - at.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/** Favor date style: "Dec 3", with the year only when it is not this one. */
export function fmtDate(iso: string): string {
  const [y, m, d] = localDay(iso).split('-').map(Number);
  const label = `${MONTHS[(m ?? 1) - 1]} ${d}`;
  return y === new Date().getFullYear() ? label : `${label}, ${y}`;
}

export function daysAgo(iso: string): number {
  const now = Date.now();
  const today = new Date(now - new Date(now).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  // A full timestamp is turned into the person's own calendar day first.
  const then = localDay(iso);
  return Math.round((new Date(today).getTime() - new Date(then).getTime()) / 86400000);
}

export function ago(iso: string): string {
  const days = daysAgo(iso);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return fmtDate(iso);
}

/**
 * Inline text. The whole grammar is **bold**, `code`, [words](address) and [^1] for a source,
 * parsed in services/content.ts. Article and reply text is data and is never set as markup: an
 * address that is not approved is shown as its words, with no link.
 */
/** Whether the page shows the source list that `#source-N` links point to. A preview has none. */
export const SourcesShown = createContext(true);

export function Inline({ text, cites = false }: { text: string; cites?: boolean }) {
  const linked = useContext(SourcesShown);
  return (
    <>
      {parseInline(text).map((t, i) => {
        if (t.k === 'bold') return <strong key={i}>{t.text}</strong>;
        if (t.k === 'code') return <code key={i}>{t.text}</code>;
        if (t.k === 'cite') {
          if (!cites) return null;
          return (
            <sup key={i} className="cite">
              {linked ? (
                <a href={`#source-${t.n}`} aria-label={`Source ${t.n}`}>
                  {t.n}
                </a>
              ) : (
                <span aria-label={`Source ${t.n}`}>{t.n}</span>
              )}
            </sup>
          );
        }
        if (t.k === 'link') {
          const href = safeHref(t.href);
          if (!href) return <Fragment key={i}>{t.text}</Fragment>;
          return href.kind === 'internal' ? (
            <Link key={i} to={href.to}>
              {t.text}
            </Link>
          ) : (
            <a key={i} href={href.to} target="_blank" rel="noopener noreferrer">
              {t.text}
              <span className="sr"> (opens outside idk)</span>
            </a>
          );
        }
        return <Fragment key={i}>{t.text}</Fragment>;
      })}
    </>
  );
}

/** Reply text: paragraphs, and a numbered list when every line of a block is numbered. */
export function Prose({ text }: { text: string }) {
  return (
    <>
      {text.split(/\n{2,}/).map((chunk, i) => {
        const lines = chunk.split('\n');
        if (lines.every((l) => /^\d+\.\s/.test(l))) {
          return (
            <ol key={i}>
              {lines.map((l, j) => (
                <li key={j}>
                  <Inline text={l.replace(/^\d+\.\s/, '')} />
                </li>
              ))}
            </ol>
          );
        }
        return (
          <p key={i}>
            <Inline text={chunk} />
          </p>
        );
      })}
    </>
  );
}

/** A page title in the Favor manner: lowercase, ending in a period. */
export function Title({
  children,
  as: Tag = 'h1',
  className = '',
  id,
}: {
  children: string;
  as?: 'h1' | 'h2' | 'h3';
  className?: string;
  id?: string;
}) {
  const text = /[.?!]$/.test(children) ? children : `${children}.`;
  return (
    <Tag className={`title ${className}`} id={id}>
      {text}
    </Tag>
  );
}

/** An on/off setting. A real switch: it says its state, and Space or Enter flips it. */
export function Switch({
  on,
  onChange,
  label,
  note,
  disabled,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  label: ReactNode;
  note?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="switch">
      <div className="switch__text">
        <span id={id} className="switch__label">
          {label}
        </span>
        {note && <span className="switch__note">{note}</span>}
      </div>
      <button
        role="switch"
        aria-checked={on}
        aria-labelledby={id}
        disabled={disabled}
        className="switch__track"
        onClick={() => onChange(!on)}
      >
        <span className="switch__state" aria-hidden="true">
          {on ? 'on' : 'off'}
        </span>
        <span className="switch__thumb" />
      </button>
    </div>
  );
}

export interface MenuItem {
  label: string;
  icon?: string;
  onSelect: () => void;
  danger?: boolean;
  /** Items that share a group sit under one small heading. */
  group?: string;
  /** Marks an item that exists only for whoever is reviewing the prototype. */
  sim?: boolean;
}

/**
 * A small menu that opens from a button. It is placed against the button with fixed positioning,
 * so a scrolling list around it never clips it. Escape and a click elsewhere close it.
 */
export function Menu({
  label,
  items,
  children,
  className = 'iconbtn',
  side = 'below',
  head,
  named = false,
}: {
  label: string;
  items: MenuItem[];
  children: ReactNode;
  className?: string;
  side?: 'below' | 'above';
  head?: ReactNode;
  /** The button shows its own words, so they are its name (WCAG 2.5.3); `label` names only the menu. */
  named?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !button.current || !list.current) return;
    const b = button.current.getBoundingClientRect();
    const m = list.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(b.left, innerWidth - m.width - 8));
    const below = b.bottom + 6;
    const above = b.top - m.height - 6;
    const top = side === 'above' || below + m.height > innerHeight - 8 ? Math.max(8, above) : below;
    setAt({ left, top });
    list.current.querySelector<HTMLElement>('button')?.focus();
  }, [open, side]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key !== 'Escape') return;
        button.current?.focus();
      } else if (list.current?.contains(e.target as Node) || button.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  function arrows(e: React.KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const buttons = [...(list.current?.querySelectorAll<HTMLElement>('button') ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLElement);
    buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
  }

  return (
    <>
      <button
        ref={button}
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={named ? undefined : label}
        onClick={() => setOpen(!open)}
      >
        {children}
      </button>
      {open && (
        <div
          ref={list}
          className="menu"
          role="menu"
          aria-label={label}
          onKeyDown={arrows}
          style={{ left: at?.left ?? 0, top: at?.top ?? 0, visibility: at ? 'visible' : 'hidden' }}
        >
          {head}
          {items.map((item, i) => (
            <Fragment key={item.label}>
              {item.group && item.group !== items[i - 1]?.group && (
                <p className="menu__group">
                  {item.group}
                  {item.sim && <span className="sim">prototype</span>}
                </p>
              )}
              <button
                role="menuitem"
                data-danger={item.danger || undefined}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
              >
                {item.icon && <Icon name={item.icon} size={16} />}
                {item.label}
              </button>
            </Fragment>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * The question asked before anything that cannot be taken back. It names what will happen, and
 * the way out is always the first thing focus lands on.
 */
export function Confirm({
  title,
  children,
  yes,
  no = 'never mind',
  tone = 'ink',
  onYes,
  onClose,
}: {
  title: string;
  children: ReactNode;
  yes: string;
  no?: string;
  /** Orange is kept for filing a request and publishing an article. Everything else is ink. */
  tone?: 'ink' | 'go';
  onYes: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="ask"
      aria-labelledby={id}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current?.close();
      }}
    >
      <div className="ask__in">
        <h2 id={id} className="title title--s">
          {title}
        </h2>
        <div className="ask__body">{children}</div>
        <div className="ask__acts">
          <button className="btn btn--line" autoFocus onClick={() => ref.current?.close()}>
            {no}
          </button>
          <button
            className={`btn btn--${tone}`}
            onClick={() => {
              onYes();
              ref.current?.close();
            }}
          >
            {yes}
          </button>
        </div>
      </div>
    </dialog>
  );
}
