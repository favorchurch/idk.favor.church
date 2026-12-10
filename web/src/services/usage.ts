import { useCallback, useEffect, useState } from 'react';
import { usage as loadUsage } from '../api/client';
import type { UsageReading } from '../api/types';

/** The server owns the cross-instance five-minute throttle; a failed poll keeps the last reading. */
export function useUsage(enabled: boolean) {
  const [reading, setReading] = useState<UsageReading | null>(null);
  const refresh = useCallback(async () => {
    if (!enabled) return;
    try { setReading(await loadUsage()); } catch { /* Usage never prevents asking. */ }
  }, [enabled]);
  useEffect(() => {
    if (!enabled) { setReading(null); return; }
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [enabled, refresh]);
  return { reading, refresh };
}
