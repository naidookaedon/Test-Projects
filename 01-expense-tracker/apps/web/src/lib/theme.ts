import { useSyncExternalStore } from 'react';

const query = () => window.matchMedia?.('(prefers-color-scheme: dark)');

/** Whether the OS is in dark mode, for the few places that need a concrete colour (charts). */
export function useDarkMode(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = query();
      mq?.addEventListener('change', cb);
      return () => mq?.removeEventListener('change', cb);
    },
    () => query()?.matches ?? false,
    () => false,
  );
}
