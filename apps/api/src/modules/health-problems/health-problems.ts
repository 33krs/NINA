import { isCalendarDay } from '../../common/calendar-day';
import type { ValidationDetail } from '../../common/validation-exception';
import { diagnosisByCode } from '../encounters/diagnosis-catalog';

/** The most problems a page of the list holds. */
export const HEALTH_PROBLEMS_PAGE_SIZE = 50;

/** A problem as it is stored; the days are DATE columns, read at UTC midnight. */
export interface HealthProblemRow {
  id: string;
  code: string;
  status: 'ACTIVE' | 'RESOLVED';
  startedOn: Date;
  resolvedOn: Date | null;
}

/** A problem as the API answers it. */
export interface HealthProblemView {
  id: string;
  code: string;
  name: string;
  status: 'ACTIVE' | 'RESOLVED';
  startedOn: string;
  resolvedOn: string | null;
}

/** The calendar day of a DATE column. */
export const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

/** What is wrong with a day a client sends: not a real day, or not yet reached. */
function dayViolations(
  field: string,
  value: string | undefined,
  today: string,
): ValidationDetail[] {
  if (value === undefined) return [];
  if (!isCalendarDay(value))
    return [{ field, message: `${field} must be a calendar day (YYYY-MM-DD)` }];
  // Both are YYYY-MM-DD, so comparing the text compares the days.
  if (value > today)
    return [{ field, message: `${field} must not be in the future` }];
  return [];
}

/**
 * What is wrong with a new problem, all at once: a code that is not in the
 * catalog, and a start day that is not a real day or is in the future. The
 * rules that need the patient (not before the birth) are the service's.
 */
export function addProblemViolations(
  input: { code: string; startedOn?: string },
  today: string,
): ValidationDetail[] {
  const violations: ValidationDetail[] = [];
  if (!diagnosisByCode(input.code))
    violations.push({
      field: 'code',
      message: 'code must be a diagnosis of the catalog',
    });
  violations.push(...dayViolations('startedOn', input.startedOn, today));
  return violations;
}

/**
 * What is wrong with the problems a patient is created with, each named by its
 * place in the list: the rules of a new problem, none before the birth and no
 * code twice.
 */
export function firstProblemsViolations(
  problems: { code: string; startedOn?: string }[],
  born: string,
  today: string,
): ValidationDetail[] {
  return problems.flatMap((problem, index) => {
    const violations = addProblemViolations(problem, today);
    if (!violations.length && (problem.startedOn ?? today) < born)
      violations.push({
        field: 'startedOn',
        message: 'startedOn must not be before the patient was born',
      });
    if (problems.findIndex(({ code }) => code === problem.code) !== index)
      violations.push({ field: 'code', message: 'code must not be repeated' });
    return violations.map(({ field, message }) => ({
      field: `problems.${index}.${field}`,
      message: `problems.${index}.${message}`,
    }));
  });
}

/** What is wrong with the day a problem is resolved: not a real day, or in the future. */
export function resolveProblemViolations(
  input: { resolvedOn?: string },
  today: string,
): ValidationDetail[] {
  return dayViolations('resolvedOn', input.resolvedOn, today);
}

/**
 * A problem as it is answered: days as YYYY-MM-DD and the name from the
 * catalog. A stored code that is no longer in the catalog keeps its place,
 * without a name.
 */
export function healthProblemView(row: HealthProblemRow): HealthProblemView {
  return {
    id: row.id,
    code: row.code,
    name: diagnosisByCode(row.code)?.name ?? '',
    status: row.status,
    startedOn: dayOf(row.startedOn),
    resolvedOn: row.resolvedOn ? dayOf(row.resolvedOn) : null,
  };
}
