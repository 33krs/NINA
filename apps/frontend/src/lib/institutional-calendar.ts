/** The institutional calendar (docs/institutional-calendar.md). */

import { addDays } from './agenda.ts';
import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import { formatDay } from './patient-record.ts';

export type BlockType = 'GENERAL' | 'PHARMACY' | 'AGENDA';

export const BLOCK_TYPES: readonly {
  type: BlockType;
  label: string;
  /** What a day of the grid has room for. */
  short: string;
}[] = [
  { type: 'GENERAL', label: 'Bloqueo general', short: 'General' },
  { type: 'PHARMACY', label: 'Bloqueo farmacia', short: 'Farmacia' },
  { type: 'AGENDA', label: 'Bloqueo agenda', short: 'Agenda' },
];

export interface CalendarBlock {
  id: string;
  /** A calendar day, YYYY-MM-DD. */
  day: string;
  type: BlockType;
  reason: string;
  blockedAt: string;
  blockedBy: { id: string; username: string };
}

/** What GET /institutional-calendar answers. */
export interface InstitutionalCalendar {
  blocks: CalendarBlock[];
  /** How many prescriptions have their next dispatch on each day. */
  deliveries: { day: string; count: number }[];
  /** How many appointments, not cancelled, each day has. */
  appointments: { day: string; count: number }[];
}

const MONTHS = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
] as const;

/** The month of a day, YYYY-MM. */
export const monthOf = (day: string) => day.slice(0, 7);

/** The month `count` months after (or before, when negative) another. */
export function otherMonth(month: string, count: number): string {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + count, 1))
    .toISOString()
    .slice(0, 7);
}

export const monthLabel = (month: string) =>
  `${MONTHS[Number(month.slice(5)) - 1]} de ${month.slice(0, 4)}`;

const lastDay = (month: string) => addDays(`${otherMonth(month, 1)}-01`, -1);

/** The weeks of a month, Monday first; null outside of it. */
export function monthWeeks(month: string): (string | null)[][] {
  const first = `${month}-01`;
  const before = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const cells = Array.from({ length: 42 }, (_, index) => {
    const day = addDays(first, index - before);
    return monthOf(day) === month ? day : null;
  });
  return Array.from({ length: 6 }, (_, week) =>
    cells.slice(week * 7, week * 7 + 7),
  ).filter((week) => week.some(Boolean));
}

/** The month on screen and the following one, which the side shows. */
export const calendarPath = (month: string) =>
  `/institutional-calendar?from=${month}-01&to=${lastDay(otherMonth(month, 1))}`;

/** The seven days of a week of the agenda, from its Monday. */
export const weekCalendarPath = (start: string) =>
  `/institutional-calendar?from=${start}&to=${addDays(start, 6)}`;

/** The days with no new appointments, each with the block that shuts it. */
export const agendaBlocks = (
  blocks: readonly CalendarBlock[],
): Map<string, CalendarBlock> =>
  new Map(
    blocks
      .filter(({ type }) => type !== 'PHARMACY')
      .map((block) => [block.day, block]),
  );

export const agendaClosedText = ({ reason }: CalendarBlock) =>
  `Agenda cerrada: ${reason}`;

export const BLOCKS_PATH = '/institutional-calendar/blocks';

export const unblockPath = (id: string) =>
  `${BLOCKS_PATH}/${encodeURIComponent(id)}/removal`;

export interface BlockDraft {
  type: BlockType | '';
  reason: string;
}

export interface BlockInput {
  day: string;
  type: BlockType;
  reason: string;
}

export function blockInput(
  day: string,
  draft: BlockDraft,
): { ok: true; input: BlockInput } | { ok: false; error: string } {
  const reason = draft.reason.trim();
  if (!draft.type) return { ok: false, error: 'Elige el tipo de bloqueo.' };
  if (!reason) return { ok: false, error: 'Escribe el motivo del bloqueo.' };
  return { ok: true, input: { day, type: draft.type, reason } };
}

const typeOf = (type: BlockType) =>
  BLOCK_TYPES.find((candidate) => candidate.type === type)!;

export const shortType = (type: BlockType) => typeOf(type).short;

export const blockText = ({ type, reason, blockedBy }: CalendarBlock) =>
  `${typeOf(type).label} · Motivo: ${reason} · Responsable: ${blockedBy.username}`;

export const deliveriesText = (count: number) =>
  count === 1 ? '1 próximo despacho' : `${count} próximos despachos`;

export const appointmentsText = (count: number) =>
  count === 1 ? '1 hora dada' : `${count} horas dadas`;

/** All a day of the grid says, for its tooltip and its accessible name. */
export const dayText = (
  day: string,
  block: CalendarBlock | undefined,
  deliveries: number,
  appointments = 0,
) =>
  [
    formatDay(day),
    ...(block ? [blockText(block)] : []),
    ...(deliveries ? [deliveriesText(deliveries)] : []),
    ...(appointments ? [`Con Agendas: ${appointmentsText(appointments)}`] : []),
  ].join(' · ');

/** The warning for a next dispatch on a closed day; nothing on another. */
export function closedNotice(
  closed: readonly { day: string; reason: string }[],
  day: string | null,
): string {
  const found = closed.find((candidate) => candidate.day === day);
  return found
    ? `Farmacia no atiende el ${formatDay(found.day)}: ${found.reason}.`
    : '';
}

const UNCONFIRMED =
  'No se pudo confirmar el cambio. Revisa el calendario antes de intentarlo de nuevo.';

export function blockFailureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'CALENDAR_DAY_BLOCKED')
      return 'Ese día ya está bloqueado. Se actualizó el calendario.';
    if (error.status === 400)
      return 'Revisa los datos: solo se puede bloquear el día actual o uno futuro.';
  }
  if (error instanceof SubmissionUnconfirmedError) return UNCONFIRMED;
  return 'No se pudo bloquear el día. Inténtalo de nuevo.';
}

export function unblockFailureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'CALENDAR_BLOCK_NOT_FOUND')
      return 'Ese día ya se había desbloqueado. Se actualizó el calendario.';
    if (error.code === 'CALENDAR_DAY_PAST')
      return 'Ese día ya pasó: no se puede desbloquear.';
  }
  if (error instanceof SubmissionUnconfirmedError) return UNCONFIRMED;
  return 'No se pudo desbloquear el día. Inténtalo de nuevo.';
}
