'use client';

/* global HTMLElement */

import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** The place in the menu where the screen on show adds its own list. */
export const SideMenuSlot = createContext<HTMLElement | null>(null);

/**
 * The second list of the menu, under the areas of the application: the sections
 * of a record or the views of the pharmacy. The screen on show owns it.
 */
export function SideMenu({
  label,
  title,
  wraps = false,
  children,
}: Readonly<{
  label: string;
  title: string;
  /** On a narrow screen, show every entry on as many lines as they need. */
  wraps?: boolean;
  children: ReactNode;
}>) {
  const slot = useContext(SideMenuSlot);
  if (!slot) return null;
  return createPortal(
    <nav aria-label={label} className="border-t pt-3">
      <p className="px-3 pb-1 text-sm font-semibold text-gray-600">{title}</p>
      {/* By default one row on a narrow screen, so the content is not pushed far
          down. */}
      <ul
        className={`flex gap-1 lg:flex-col lg:flex-nowrap lg:gap-0.5 ${wraps ? 'flex-wrap' : 'overflow-x-auto lg:overflow-visible'}`}
      >
        {children}
      </ul>
    </nav>,
    slot,
  );
}
