import { useSyncExternalStore } from 'react';

const subscribe = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};
const read = () => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';

/** The token from an emailed link (#token=…). Null while the page is still loading. */
export const useLinkToken = () => useSyncExternalStore(subscribe, read, () => null);
