import { useId, type ReactNode } from 'react';
import './usage.css';

/** Reset time is displayed in the viewer's local timezone. */
export function formatUsageReset(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(date);
  const hour = date.getHours();
  const minutes = date.getMinutes();
  return `${weekday} ${hour % 12 || 12}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}${hour < 12 ? 'AM' : 'PM'}`;
}

export function UsageTooltip({ nearLimit }: { nearLimit: boolean }) {
  return (
    <details className="usage-tooltip">
      <summary aria-label="About our usage">i</summary>
      <p>
        Favor covers this AI usage for all of us each month, and we all share it. Use it thoughtfully so there's enough to go around.{' '}
        <span className={nearLimit ? 'usage-tooltip__emphasis' : undefined}>Have your own ChatGPT or Claude? Use your own AI anytime.</span>
      </p>
    </details>
  );
}

/** Presentational only: the caller supplies the Ask-authorized, cached usage reading. */
export function UsageMeter({ percent, resetsAt }: { percent: number; resetsAt: string }) {
  const label = useId();
  if (!Number.isFinite(percent) || !formatUsageReset(resetsAt)) return null;
  const bounded = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <section className="usage-meter" aria-labelledby={label}>
      <div className="usage-meter__heading"><strong id={label}>Our usage</strong> <UsageTooltip nearLimit={percent >= 90} /></div>
      <p>{bounded}% used</p>
      <progress max={100} value={bounded} aria-label="Our usage" />
      <p>Resets {formatUsageReset(resetsAt)}</p>
    </section>
  );
}

/** Action supplied by the caller so it can reuse the appropriate own-AI flow. */
export function OutOfUsage({ reason, resetsAt, action }: { reason: 'budget' | 'provider' | 'paused'; resetsAt: string; action: ReactNode }) {
  const title = useId();
  const heading = reason === 'budget' ? "We've used this month's shared AI." : reason === 'provider'
    ? 'Our shared AI is out of credit right now.' : 'Our shared AI is paused while we check something.';
  return (
    <section className="out-of-usage" aria-labelledby={title}>
      <h2 id={title}>{heading}</h2>
      <p>{reason === 'budget' ? `It resets ${formatUsageReset(resetsAt)}. Until then, you can keep going with your own ChatGPT or Claude.` : 'You can keep going with your own ChatGPT or Claude.'}</p>
      {action}
    </section>
  );
}
