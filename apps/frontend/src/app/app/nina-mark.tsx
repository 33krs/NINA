/*
 * The logo of NINA. It is drawn in shapes, which print even when the browser
 * leaves backgrounds out, and does not depend on a font being there.
 */

const HEART =
  'M24 44C10 35 3 27 3 17.500C3 10.500 8.500 5 15.500 5c3.800 0 6.800 1.800 8.500 4.800C25.700 6.800 28.700 5 32.500 5 39.500 5 45 10.500 45 17.500 45 27 38 35 24 44Z';
const PULSE = 'M6 23h10l3.500-8 6 16 4-11 2.500 3h10';

// The same mark for the tab, inlined: the API serves no icon file.
export const NINA_ICON = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path d="${HEART}" fill="#1d4ed8"/><path d="${PULSE}" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
)}`;

/** A heart crossed by a pulse. */
export function NinaMark({ className }: Readonly<{ className?: string }>) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className={className}>
      <path d={HEART} className="fill-blue-700" />
      <path
        d={PULSE}
        fill="none"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-white"
      />
    </svg>
  );
}

/** The name, in rounded lower case letters. */
export function NinaWordmark({ className }: Readonly<{ className?: string }>) {
  return (
    <svg
      viewBox="2 4 129 54"
      role="img"
      aria-label="NINA"
      className={className}
    >
      <g
        fill="none"
        strokeWidth="9.5"
        strokeLinecap="round"
        className="stroke-gray-900"
      >
        <path d="M7 52V27M7 37c0-7 5-11 11-11s11 4 11 11v15" />
        <path d="M46 52V27" />
        <path d="M63 52V27M63 37c0-7 5-11 11-11s11 4 11 11v15" />
        <circle cx="113" cy="39.5" r="12.5" />
        <path d="M126 27v25" />
      </g>
      <circle cx="46" cy="11" r="5.8" className="fill-gray-900" />
    </svg>
  );
}

/** The mark and the name side by side, sized by the text around them. */
export function NinaLogo({ className = '' }: Readonly<{ className?: string }>) {
  return (
    <span className={`inline-flex items-center gap-[0.25em] ${className}`}>
      <NinaMark className="h-[1.25em] w-[1.25em] shrink-0" />
      <NinaWordmark className="h-[1em]" />
    </span>
  );
}
