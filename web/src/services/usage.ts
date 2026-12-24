import { useCallback, useEffect, useRef, useState } from 'react';
import { usage as loadUsage, usageAvailability } from '../api/client';
import type { UsageReading } from '../api/types';

/** The server owns the cross-instance five-minute throttle; a failed poll keeps the last reading. */
export function useUsage(enabled: boolean) {
  const [reading, setReading] = useState<UsageReading | null>(null);
  const [availability, setAvailability] = useState<{ reason: 'budget' | 'provider' | 'paused' | null; resetsAt: string } | null>(null);
  // Each read is numbered; only the newest one lands, and none lands once usage is turned off.
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    if (!enabled) return;
    const n = ++latest.current;
    const current = () => n === latest.current;
    await Promise.all([
      loadUsage().then((r) => { if (current()) setReading(r); }).catch(() => {}),
      usageAvailability().then((a) => { if (current()) setAvailability(a); }).catch(() => {
        // A stop whose own reset has passed is not kept on a failed read: the composer comes back,
        // and the service still refuses if usage is still out.
        if (current()) setAvailability((a) => (a?.reason && Date.parse(a.resetsAt) <= Date.now() ? null : a));
      }),
    ]);
  }, [enabled]);
  useEffect(() => {
    if (!enabled) { latest.current++; setReading(null); setAvailability(null); return; }
    void refresh();
    const changed = () => { void refresh(); };
    window.addEventListener('idk:usage-changed', changed);
    const timer = window.setInterval(changed, 60_000);
    return () => { window.clearInterval(timer); window.removeEventListener('idk:usage-changed', changed); };
  }, [enabled, refresh]);
  return { reading, availability, refresh };
}
