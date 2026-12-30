'use client';

/* global HTMLElement, MutationObserver, document, window, requestAnimationFrame, cancelAnimationFrame */

import { useEffect, useState } from 'react';
import { currentSection } from '@/lib/record-index';
import { SideMenu } from './side-menu';

interface Section {
  id: string;
  title: string;
  count?: string;
}

/**
 * The sections of the record, listed in the menu. Each one is an element of the
 * page with `data-section` and, when it holds a list, `data-count`: reading them
 * from the page keeps the menu true to what is shown.
 */
export function RecordIndex() {
  const [sections, setSections] = useState<Section[]>([]);
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    const main = document.querySelector('main');
    if (!main) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const found = [...main.querySelectorAll<HTMLElement>('[data-section]')];
      setSections(
        found.map((element) => ({
          id: element.id,
          title: element.dataset.section ?? '',
          count: element.dataset.count,
        })),
      );
      const header = main.querySelector<HTMLElement>('[data-pinned]');
      // Sections jumped to stop under the header, however tall it grew.
      if (header)
        main.style.setProperty('--pinned', `${header.offsetHeight + 16}px`);
      const page = document.documentElement;
      setCurrent(
        currentSection(
          found.map((element) => ({
            id: element.id,
            top: Math.round(element.getBoundingClientRect().top),
          })),
          // A little under the header, where a section jumped to comes to rest.
          Math.max(header?.getBoundingClientRect().bottom ?? 0, 0) + 48,
          page.scrollHeight > window.innerHeight &&
            window.innerHeight + window.scrollY >= page.scrollHeight - 2,
          window.location.hash.slice(1),
        ),
      );
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(read);
    };
    schedule();
    // Sections arrive as their data does.
    const observer = new MutationObserver(schedule);
    observer.observe(main, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-count'],
    });
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    window.addEventListener('hashchange', schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('hashchange', schedule);
    };
  }, []);

  if (sections.length === 0) return null;
  return (
    <SideMenu label="En esta ficha" title="En esta ficha">
      {sections.map(({ id, title, count }) => (
        <li key={id} className="shrink-0">
          <a
            href={`#${id}`}
            aria-current={id === current ? 'location' : undefined}
            className="index-link"
          >
            <span>{title}</span>
            {count !== undefined && (
              <span className="tabular-nums text-gray-600">{count}</span>
            )}
          </a>
        </li>
      ))}
    </SideMenu>
  );
}
