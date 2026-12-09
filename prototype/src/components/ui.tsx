import { Fragment, type ReactNode } from 'react';
import { person } from '../data/people';

const PATHS: Record<string, ReactNode> = {
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  out: <path d="M14 5h5v5M19 5l-8 8M11 7H7a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-4" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  edit: (
    <>
      <path d="M4.5 19.5h3.6L19 8.6a2.1 2.1 0 0 0-3-3L5.1 16.5l-.6 3Z" />
      <path d="M14.3 7.3l3 3" />
    </>
  ),
  flag: <path d="M6 21V4M6 5h11l-2 4 2 4H6" />,
  chev: <path d="M9 6l6 6-6 6" />,
  down: <path d="M6 9l6 6 6-6" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  pause: <path d="M9 6v12M15 6v12" />,
  play: <path d="M8 5.5v13l10-6.5-10-6.5Z" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  doc: (
    <>
      <path d="M7 3.5h7l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5Z" />
      <path d="M14 3.5V8h4M9 12.5h6M9 16h4" />
    </>
  ),
  thumb: <path d="M8 20H5.5a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1H8m0 9V11m0 9h8.2a2 2 0 0 0 2-1.6l1-5.4a2 2 0 0 0-2-2.4H14l.6-3.3A2 2 0 0 0 12.700 5L8 11" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2.5" />
      <path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9" />
    </>
  ),
  sliders: <path d="M5 7h9M18 7h1M5 12h2M11 12h8M5 17h7M16 17h3M14 5v4M7 10v4M12 15v4" />,
  user: (
    <>
      <circle cx="12" cy="9" r="3.5" />
      <path d="M5 19.5c1.2-3 3.800-4.500 7-4.500s5.800 1.500 7 4.500" />
    </>
  ),
};

export function Icon({ name, size = 20 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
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
 * The pajama stripe: the mark for everything B3 wrote, suggested or is doing.
 * `live` drifts the stripe and is used only while work is really happening.
 */
export function Stripe({ live = false, children }: { live?: boolean; children?: ReactNode }) {
  return (
    <span className="b3tag" data-live={live || undefined}>
      <span className="b3tag__swatch" aria-hidden="true" />
      {children ?? 'B3'}
    </span>
  );
}

/** The ink seal means one thing: a person reviewed this. It is used nowhere else. */
export function Seal({ size = 56, stamped = false }: { size?: number; stamped?: boolean }) {
  // Scalloped circle, twelve lobes, drawn to match Favor's "Scalloped Circle" motif.
  const lobes = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    return <circle key={i} cx={50 + Math.cos(a) * 34} cy={50 + Math.sin(a) * 34} r="13.5" />;
  });
  return (
    <svg className="seal" data-stamped={stamped || undefined} width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <g fill="currentColor">
        {lobes}
        <circle cx="50" cy="50" r="36" />
      </g>
      <path d="M33 51l11.5 11.500L68 39" fill="none" stroke="var(--paper)" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Byline({ id }: { id: string }) {
  const p = person(id);
  return p.isBot ? <Stripe>B3</Stripe> : <span className="byline">{p.name}</span>;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Favor date style: "Dec 3", with the year only when it is not this one. */
export function fmtDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const label = `${MONTHS[(m ?? 1) - 1]} ${d}`;
  return y === new Date().getFullYear() ? label : `${label}, ${y}`;
}

export function ago(iso: string): string {
  const days = Math.round((Date.now() - new Date(iso.slice(0, 10)).getTime()) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return fmtDate(iso);
}

/** Inline text: **bold** only. Article and reply text is data, never markup. */
export function Inline({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
        part.startsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>,
      )}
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
export function Title({ children, as: Tag = 'h1', className = '' }: { children: string; as?: 'h1' | 'h2'; className?: string }) {
  const text = /[.?!]$/.test(children) ? children : `${children}.`;
  return <Tag className={`title ${className}`}>{text}</Tag>;
}
