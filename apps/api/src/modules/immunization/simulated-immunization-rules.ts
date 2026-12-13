/** The longest vaccine code a simulated immunization accepts. */
export const VACCINE_CODE_MAX_LENGTH = 120;

/**
 * Registration rules shared by /simulation/immunizations/register and
 * POST /patients/:id/immunizations, so both entry points accept the same data.
 */
export function isVaccineCode(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= VACCINE_CODE_MAX_LENGTH &&
    value.trim().length > 0 &&
    ![...value].some(
      (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
    )
  );
}

/** A real calendar date written as YYYY-MM-DD. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}
