/*
 * The practice RUT of the patient form (apps/frontend/src/lib/practice-rut.ts).
 * The API cannot import the frontend package, so it keeps this copy;
 * seed-basics.spec.ts compares both on many values so they cannot drift apart.
 */

/** The band practice RUTs are drawn from (the frontend generator's own choice). */
export const PRACTICE_RUT_MIN = 30_000_000;
export const PRACTICE_RUT_MAX = 39_999_999;

// Read from the right, the digits of the body are weighted 2 to 7, then again.
const WEIGHTS = [2, 3, 4, 5, 6, 7] as const;

/** The check digit of a RUT body written as digits only: `0` to `9`, or `K`. */
export function rutCheckDigit(body: string): string {
  if (!/^\d+$/.test(body))
    throw new RangeError('A RUT body is made of digits only');
  let sum = 0;
  for (let position = 0; position < body.length; position++)
    sum +=
      Number(body[body.length - 1 - position]) *
      WEIGHTS[position % WEIGHTS.length];
  const digit = 11 - (sum % 11);
  if (digit === 11) return '0';
  return digit === 10 ? 'K' : String(digit);
}

/** The practice RUT, such as `31.234.567-6`, that `value` in [0, 1) selects. */
export function formatPracticeRut(value: number): string {
  const size = PRACTICE_RUT_MAX - PRACTICE_RUT_MIN + 1;
  const offset = Math.min(Math.floor(value * size), size - 1);
  const body = String(PRACTICE_RUT_MIN + offset);
  return `${body.slice(0, 2)}.${body.slice(2, 5)}.${body.slice(5)}-${rutCheckDigit(body)}`;
}
