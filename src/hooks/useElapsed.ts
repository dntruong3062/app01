import { useEffect, useState } from 'react';

/** Seconds elapsed since an ISO timestamp, refreshed every second. Returns 0 when there is no timestamp. */
export function useElapsed(startedAt: string | null | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  if (!startedAt) return 0;
  return Math.max(0, (now - Date.parse(startedAt)) / 1000);
}
