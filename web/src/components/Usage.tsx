import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Icon } from './ui';
import './usage.css';

const WEEK_MS = 6 * 24 * 60 * 60 * 1000;

/** Reset time is displayed in the viewer's local timezone, in Favor's format: "Fri 6AM". The
 *  period is monthly, so a reset more than six days off names its date ("Jan 23 6AM"): a weekday
 *  alone would read as this week. */
export function formatUsageReset(value: string, now: number = Date.now()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const day = Math.abs(date.getTime() - now) > WEEK_MS
    ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(date)
    : new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(date);
  const hour = date.getHours();
  const minutes = date.getMinutes();
  return `${day} ${hour % 12 || 12}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}${hour < 12 ? 'AM' : 'PM'}`;
}

/** A small disclosure, not a hover tip, so it works by touch and keyboard. Escape or a tap
 *  elsewhere closes it. */
export function UsageTooltip({ nearLimit }: { nearLimit: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const close = (event: Event) => {
      if (!el.open) return;
      if (event instanceof KeyboardEvent) {
        // Escape elsewhere, as in the composer, belongs to that place: it neither closes the tip
        // nor pulls focus here.
        if (event.key !== 'Escape' || !el.contains(document.activeElement)) return;
        el.open = false;
        el.querySelector('summary')?.focus();
      } else if (!el.contains(event.target as Node)) {
        el.open = false;
      }
    };
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', close);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', close);
    };
  }, []);
  return (
    <details ref={ref} className="usage-tip">
      <summary aria-label="About our usage">
        <Icon name="info" size={16} />
      </summary>
      <p className="usage-tip__pop">
        Favor covers this AI for all of us each month, and we share it. Use it thoughtfully so there's enough to go around.{' '}
        <span className={nearLimit ? 'usage-tip__own usage-tip__own--near' : 'usage-tip__own'}>
          Have your own ChatGPT or Claude? You can use your own AI anytime.
        </span>
      </p>
    </details>
  );
}

/** Presentational only: the caller supplies the Ask-authorized, cached usage reading. */
export function UsageMeter({ percent, resetsAt }: { percent: number; resetsAt: string }) {
  const label = useId();
  const reset = formatUsageReset(resetsAt);
  if (!Number.isFinite(percent) || !reset) return null;
  const bounded = Math.max(0, Math.min(100, Math.round(percent)));
  const near = bounded >= 90;
  return (
    <div className={near ? 'usage usage--near' : 'usage'} role="group" aria-labelledby={label}>
      <span className="usage__name" id={label}>Our usage</span>
      <UsageTooltip nearLimit={near} />
      <progress className="usage__bar" max={100} value={bounded} aria-label={`Our usage, ${bounded}% used`} />
      <span className="usage__num">{bounded}% used</span>
      <span className="usage__reset">Resets {reset}</span>
    </div>
  );
}

/** Takes the composer's place when the shared AI cannot answer. The action is supplied by the
 *  caller so it can reuse the appropriate own-AI flow. */
export function OutOfUsage({ reason, resetsAt, action }: { reason: 'budget' | 'provider' | 'paused'; resetsAt: string; action: ReactNode }) {
  const title = useId();
  const reset = formatUsageReset(resetsAt);
  const heading = reason === 'budget'
    ? "we've used this month's shared AI."
    : reason === 'provider'
      ? 'our shared AI is out of credit right now.'
      : 'our shared AI is paused while we check something.';
  const body = reason === 'budget' && reset
    ? `It resets ${reset}. Until then, you can keep going with your own ChatGPT or Claude.`
    : 'You can keep going with your own ChatGPT or Claude.';
  return (
    <section className="outofusage" aria-labelledby={title}>
      <h2 id={title} className="title title--s">{heading}</h2>
      <p className="outofusage__body">{body}</p>
      <div className="outofusage__act">{action}</div>
    </section>
  );
}
