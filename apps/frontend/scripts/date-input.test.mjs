import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  caretAfterDigits,
  editDate,
  dateFromText,
  dateToText,
  maskDate,
} from '../src/lib/date-input.ts';
import { asksBirthData } from '../src/lib/patients.ts';

test('the digits typed one after the other become a day', () => {
  let text = '';
  const steps = [...'15081990'].map((digit) => (text = maskDate(text + digit)));
  assert.deepEqual(steps, [
    '1',
    '15',
    '15-0',
    '15-08',
    '15-08-1',
    '15-08-19',
    '15-08-199',
    '15-08-1990',
  ]);
  assert.equal(maskDate('15-08-19905'), '15-08-1990');
});

test('a separator closes a day or month of one digit', () => {
  assert.equal(maskDate('5/'), '05-');
  assert.equal(maskDate('5/8/1990'), '05-08-1990');
  assert.equal(maskDate('15-'), '15-');
  assert.equal(maskDate('15-08-'), '15-08-');
  assert.equal(maskDate(' 15.08.1990 '), '15-08-1990');
});

test('deleting is never undone by the separators', () => {
  assert.equal(maskDate('15-08-'), '15-08-');
  assert.equal(maskDate('15-08'), '15-08');
  assert.equal(maskDate('15-0'), '15-0');
  assert.equal(maskDate('15'), '15');
  assert.equal(maskDate(''), '');
});

test('a day pasted year first is understood', () => {
  assert.equal(maskDate('1990-08-15'), '15-08-1990');
});

test('other characters are left out', () => {
  assert.equal(maskDate('1a5b'), '15');
  assert.equal(maskDate('-'), '');
});

test('only a whole day that exists is a date', () => {
  assert.equal(dateFromText('15-08-1990'), '1990-08-15');
  assert.equal(dateFromText('29-02-2024'), '2024-02-29');
  for (const text of ['', '15-08', '15-08-199', '31-02-2024', '29-02-2023'])
    assert.equal(dateFromText(text), null, text);
});

test('a stored day is shown day first', () => {
  assert.equal(dateToText('1990-08-15'), '15-08-1990');
  assert.equal(dateToText(''), '');
  assert.equal(dateToText('nonsense'), '');
});

test('the caret stays after the same digits', () => {
  assert.equal(caretAfterDigits('15-08-1990', 0), 0);
  assert.equal(caretAfterDigits('15-08-1990', 2), 2);
  assert.equal(caretAfterDigits('15-08-1990', 3), 4);
  assert.equal(caretAfterDigits('15-08-1990', 8), 10);
  assert.equal(caretAfterDigits('15', 5), 2);
});

test('a year half typed is never the year of a small child', () => {
  for (const day of ['0001-12-08', '0002-12-08', '0019-12-08', '0201-12-08'])
    assert.equal(asksBirthData(day, '2026-12-28'), false, day);
});

test('a correction in the middle leaves the other digits where they are', () => {
  assert.equal(editDate('5-08-1990', 0), '5-08-1990');
  assert.equal(editDate('25-08-1990', 1), '25-08-1990');
  assert.equal(editDate('15-08-990', 6), '15-08-990');
  // A whole day has no room left: the digit takes the place of the next one.
  assert.equal(editDate('125-08-1990', 1), '15-08-1990');
  assert.equal(editDate('151-08-1990', 3), '15-18-1990');
  assert.equal(editDate('15-08-1990', 10), '15-08-1990');
  assert.equal(editDate('150', 3), '15-0');
});
