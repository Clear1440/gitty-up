import { useSyncExternalStore } from 'react';
import { StorageHelper } from './StorageHelper.js';

const KEY = 'gitty-up.time-style';

/** How times are shown: 'relative', as in "3 days ago", or 'absolute', as in "3/4/26, 3:15 PM". */
export const TIME_STYLES = ['relative', 'absolute'];

const readStored = () => {
  const stored = StorageHelper.read(KEY, 'relative');
  return TIME_STYLES.includes(stored) ? stored : 'relative';
};

let current = readStored();
const listeners = new Set();

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function setTimeStyle(next) {
  current = next;
  StorageHelper.write(KEY, next);
  for (const listener of listeners) listener();
}

/**
 * The one way times are shown across the app, remembered between sessions, and a toggle
 * between the two. Every time on screen changes together when it flips.
 */
export function useTimeStyle() {
  const style = useSyncExternalStore(subscribe, () => current);
  const toggle = () => setTimeStyle(style === 'relative' ? 'absolute' : 'relative');
  return [style, toggle];
}
