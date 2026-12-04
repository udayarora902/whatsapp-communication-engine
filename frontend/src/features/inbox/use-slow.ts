'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';

// Turns true when a pending state outlasts the threshold, so slow networks get an explanation
// instead of a skeleton that seems stuck.
export function useSlow(pending: boolean, afterMs = 5_000): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const id = window.setTimeout(() => setSlow(true), afterMs);
    return () => {
      window.clearTimeout(id);
      setSlow(false);
    };
  }, [pending, afterMs]);
  return pending && slow;
}

// Browser connectivity, for the offline banner.
function subscribe(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}
