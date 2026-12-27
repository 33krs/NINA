import { useEffect, useRef } from 'react';

/**
 * For a panel that opens away from the button that asked for it, possibly off
 * screen: brings it into view and gives it the keyboard when it appears. The
 * element needs `tabIndex={-1}`.
 */
export function useRevealed<
  T extends globalThis.HTMLElement = globalThis.HTMLElement,
>() {
  const panel = useRef<T>(null);
  useEffect(() => {
    // Centred: a panel may still grow downwards as its data arrives.
    panel.current?.scrollIntoView({ block: 'center' });
    panel.current?.focus({ preventScroll: true });
  }, []);
  return panel;
}
