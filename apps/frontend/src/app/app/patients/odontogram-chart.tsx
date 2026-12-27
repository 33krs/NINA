'use client';

import {
  TEETH,
  toothLabel,
  toothPosition,
  type TeethStates,
  type ToothState,
} from '@/lib/odontogram';

const CELL_WIDTH = 36;
const TOOTH_HEIGHT = 30;
const CODE_HEIGHT = 14;
const MIDLINE_GAP = 14;
const ROW_GAP = 16;
const PADDING = 4;
const COLUMNS = 16;
const ROWS = 4;
const WIDTH = COLUMNS * CELL_WIDTH + MIDLINE_GAP + PADDING * 2;
const HEIGHT =
  ROWS * (TOOTH_HEIGHT + CODE_HEIGHT) + (ROWS - 1) * ROW_GAP + PADDING * 2;

// A state is told by its mark as well as its color, so color is never the only cue.
const LOOK: Record<ToothState | 'healthy', { fill: string; mark: string }> = {
  healthy: { fill: 'fill-white stroke-gray-500', mark: '' },
  caries: { fill: 'fill-red-200 stroke-red-700', mark: 'C' },
  restoration: { fill: 'fill-blue-200 stroke-blue-700', mark: 'O' },
  crown: { fill: 'fill-amber-200 stroke-amber-700', mark: 'Cr' },
  missing: { fill: 'fill-gray-200 stroke-gray-400', mark: '×' },
};

/**
 * The permanent and primary teeth in the FDI numbering as an SVG. With `onSelect` every
 * tooth is a button; without it the chart is read only.
 */
export function OdontogramChart({
  states,
  selected,
  onSelect,
}: Readonly<{
  states: TeethStates;
  selected: string | null;
  onSelect?: (code: string) => void;
}>) {
  return (
    <svg
      role="group"
      aria-label="Piezas dentales"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className="w-full max-w-3xl"
    >
      {TEETH.map((code) => {
        const { column, row } = toothPosition(code);
        const x =
          PADDING + column * CELL_WIDTH + (column >= 8 ? MIDLINE_GAP : 0);
        const y = PADDING + row * (TOOTH_HEIGHT + CODE_HEIGHT + ROW_GAP);
        const state = states[code];
        const look = LOOK[state ?? 'healthy'];
        const chosen = selected === code;
        return (
          <g
            key={code}
            data-tooth={code}
            transform={`translate(${x} ${y})`}
            role={onSelect ? 'button' : 'img'}
            aria-label={toothLabel(code, state)}
            aria-pressed={onSelect ? chosen : undefined}
            tabIndex={onSelect ? 0 : undefined}
            className={onSelect ? 'cursor-pointer outline-none' : undefined}
            onClick={onSelect ? () => onSelect(code) : undefined}
            onKeyDown={
              onSelect
                ? (event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    onSelect(code);
                  }
                : undefined
            }
          >
            <rect
              width={CELL_WIDTH - 4}
              height={TOOTH_HEIGHT}
              rx={6}
              className={`${look.fill} ${chosen ? 'stroke-[3]' : 'stroke-1'}`}
            />
            <text
              x={(CELL_WIDTH - 4) / 2}
              y={TOOTH_HEIGHT / 2 + 4}
              textAnchor="middle"
              className="fill-gray-900 text-[11px] font-semibold"
            >
              {look.mark}
            </text>
            <text
              x={(CELL_WIDTH - 4) / 2}
              y={TOOTH_HEIGHT + CODE_HEIGHT - 2}
              textAnchor="middle"
              className="fill-gray-600 text-[10px]"
            >
              {code}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
