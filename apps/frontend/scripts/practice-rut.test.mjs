import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRACTICE_RUT_MAX,
  PRACTICE_RUT_MIN,
  generatePracticeRut,
  rutCheckDigit,
} from '../src/lib/practice-rut.ts';

// The check digit is modulo 11: the digits of the body, read from the right,
// are weighted 2, 3, 4, 5, 6, 7, 2, 3, ...; the digit is 11 minus the sum
// modulo 11, where 11 is written 0 and 10 is written K. Each vector below was
// worked out by hand.
test('computes the check digit of known bodies', () => {
  const vectors = {
    // 1*2 -> 11 - 2 = 9
    1: '9',
    // 6*2 = 12 -> 11 - (12 mod 11) = 10 -> K
    6: 'K',
    // 4*2 + 1*3 = 11 -> 11 - 0 = 11 -> 0
    14: '0',
    // 8 digits of 1 weigh 2+3+4+5+6+7+2+3 = 32 -> 11 - (32 mod 11) = 1
    11111111: '1',
    // the same weights doubled: 64 -> 11 - (64 mod 11) = 2
    22222222: '2',
    // 8*2+7*3+6*4+5*5+4*6+3*7+2*2+1*3 = 138 -> 11 - (138 mod 11) = 5
    12345678: '5',
  };
  for (const [body, digit] of Object.entries(vectors))
    assert.equal(rutCheckDigit(body), digit, `body ${body}`);
});

test('changing any single digit of the body changes the check digit', () => {
  const body = '31234567';
  const digit = rutCheckDigit(body);
  for (let position = 0; position < body.length; position++)
    for (let value = 0; value <= 9; value++) {
      if (String(value) === body[position]) continue;
      const changed = `${body.slice(0, position)}${value}${body.slice(position + 1)}`;
      assert.notEqual(rutCheckDigit(changed), digit, changed);
    }
});

test('refuses a body that is not made of digits only', () => {
  for (const body of ['', ' ', '12a', '1.2', ' 1', '1 ', '-1', '1e3'])
    assert.throws(() => rutCheckDigit(body), RangeError, JSON.stringify(body));
});

test('formats the lowest and the highest practice RUT with dots and a dash', () => {
  assert.equal(PRACTICE_RUT_MIN, 30_000_000);
  assert.equal(PRACTICE_RUT_MAX, 39_999_999);
  // 3*3 = 9 -> 2
  assert.equal(
    generatePracticeRut(() => 0),
    '30.000.000-2',
  );
  // 9 * (2+3+4+5+6+7+2) + 3*3 = 270 -> 11 - (270 mod 11) = 5
  assert.equal(
    generatePracticeRut(() => 0.999999999999),
    '39.999.999-5',
  );
});

test('never leaves the band, even when the random source returns 1', () => {
  assert.equal(
    generatePracticeRut(() => 1),
    '39.999.999-5',
  );
});

test('maps the random source linearly onto the band', () => {
  // Half of the 10,000,000 numbers of the band above its minimum: 35,000,000.
  const digit = rutCheckDigit('35000000');
  assert.equal(
    generatePracticeRut(() => 0.5),
    `35.000.000-${digit}`,
  );
});

test('every generated RUT is in the band, well formed and has a valid check digit', () => {
  for (let index = 0; index < 500; index++) {
    const rut = generatePracticeRut();
    const match = /^(\d{2})\.(\d{3})\.(\d{3})-([\dK])$/.exec(rut);
    assert.ok(match, rut);
    const body = `${match[1]}${match[2]}${match[3]}`;
    assert.ok(Number(body) >= PRACTICE_RUT_MIN, rut);
    assert.ok(Number(body) <= PRACTICE_RUT_MAX, rut);
    assert.equal(match[4], rutCheckDigit(body), rut);
  }
});

test('draws its body from the random source it is given', () => {
  const draws = [0, 0.1, 0.25, 0.5, 0.75, 0.9];
  const ruts = draws.map((draw) => generatePracticeRut(() => draw));

  assert.deepEqual(ruts, [
    '30.000.000-2',
    '31.000.000-0',
    '32.500.000-7',
    '35.000.000-3',
    '37.500.000-8',
    '39.000.000-6',
  ]);
  assert.equal(new Set(ruts).size, draws.length);
});

test('the example in the documentation is a valid RUT', () => {
  assert.equal(
    generatePracticeRut(() => 0.1234567),
    '31.234.567-6',
  );
});
