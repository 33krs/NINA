/**
 * The band the practice RUTs are drawn from. It is this generator's own
 * choice, not an official reserved range: nothing here can promise that a
 * person was never issued one of these numbers. What keeps a practice patient
 * from being a real one is the notice on the form and the server, which stores
 * every patient created from the app as simulated.
 */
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

/**
 * A practice RUT such as `31.234.567-6`: a body inside the practice band and
 * its valid check digit. `random` is a source in [0, 1), `Math.random` by
 * default; a value of 1 still stays inside the band.
 */
export function generatePracticeRut(
  random: () => number = Math.random,
): string {
  const size = PRACTICE_RUT_MAX - PRACTICE_RUT_MIN + 1;
  const offset = Math.min(Math.floor(random() * size), size - 1);
  const body = String(PRACTICE_RUT_MIN + offset);
  return `${body.slice(0, 2)}.${body.slice(2, 5)}.${body.slice(5)}-${rutCheckDigit(body)}`;
}
