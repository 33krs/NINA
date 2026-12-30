const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Whether the text is a real calendar day written year-month-day. `Date`
 * cannot say: it turns 2024-02-31 into the 1st of March.
 */
export function isCalendarDate(text: string): boolean {
  const match = DATE.exec(text);
  if (!match) return false;
  const [year, month, day] = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ];
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= DAYS_IN_MONTH[month - 1] + (leap && month === 2 ? 1 : 0);
}

/** A stored day (year-month-day) as it is written here: DD-MM-YYYY. */
export function dateToText(date: string): string {
  return DATE.test(date) ? date.split('-').reverse().join('-') : '';
}

/** The day a whole DD-MM-YYYY names, or null when half typed or not real. */
export function dateFromText(text: string): string | null {
  if (!/^\d{2}-\d{2}-\d{4}$/.test(text)) return null;
  const date = text.split('-').reverse().join('-');
  return isCalendarDate(date) ? date : null;
}

/**
 * What was typed or pasted, as DD-MM-YYYY so far. The separators are added
 * with the next digit, so deleting one is never undone, and any separator
 * closes a day or month of one digit (5/8/1990). A day pasted year first is
 * turned around.
 */
export function maskDate(typed: string): string {
  const text = typed.trim();
  if (DATE.test(text)) return dateToText(text);
  const parts = [''];
  for (const character of text) {
    const last = parts.length - 1;
    if (/\d/.test(character)) {
      if (last === 2) {
        if (parts[2].length < 4) parts[2] += character;
      } else if (parts[last].length < 2) parts[last] += character;
      else parts.push(character);
    } else if (/[-/. ]/.test(character) && last < 2 && parts[last] !== '') {
      parts[last] = parts[last].padStart(2, '0');
      parts.push('');
    }
  }
  return parts.join('-');
}

/**
 * The text after a key, with the caret where it was left. A correction before
 * the end keeps the other digits in place, so a wrong day can be typed over;
 * maskDate puts it in order when the field is left. In a whole day a digit takes
 * the place of the next one.
 */
export function editDate(typed: string, caret: number): string {
  if (caret >= typed.length || !/^[\d-]{0,11}$/.test(typed))
    return maskDate(typed);
  if (typed.length <= 10) return typed;
  const rest = typed.slice(caret);
  // One digit too many: a separator in the way moves behind it.
  return rest.startsWith('-')
    ? `${typed.slice(0, caret - 1)}-${typed[caret - 1]}${rest.slice(2)}`
    : typed.slice(0, caret) + rest.slice(1);
}

/** Where the caret goes in the text to stay after this many digits. */
export function caretAfterDigits(text: string, digits: number): number {
  let seen = 0;
  let at = 0;
  while (at < text.length && seen < digits) {
    if (/\d/.test(text[at])) seen += 1;
    at += 1;
  }
  return at;
}
