import { useCallback, useEffect, useState } from 'react';
import { usage as loadUsage, usageAvailability } from '../api/client';
import type { UsageReading } from '../api/types';

/** The server owns the cross-instance five-minute throttle; a failed poll keeps the last reading. */
export function useUsage(enabled: boolean) {
  const [reading, setReading] = useState<UsageReading | null>(null);
  const [availability, setAvailability] = useState<{ reason: 'budget' | 'provider' | 'paused' | null; resetsAt: string } | null>(null);
  const refresh = useCallback(async () => {
    if (!enabled) return;
    const [meter, state] = await Promise.allSettled([loadUsage(), usageAvailability()]);
    if (meter.status === 'fulfilled') setReading(meter.value);
    if (state.status === 'fulfilled') setAvailability(state.value);
  }, [enabled]);
  useEffect(() => {
    if (!enabled) { setReading(null); setAvailability(null); return; }
    void refresh();
    const changed = () => { void refresh(); };
    window.addEventListener('idk:usage-changed', changed);
    const timer = window.setInterval(changed, 60_000);
    return () => { window.clearInterval(timer); window.removeEventListener('idk:usage-changed', changed); };
  }, [enabled, refresh]);
  return { reading, availability, refresh };
}
