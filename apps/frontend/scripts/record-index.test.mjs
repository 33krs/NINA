import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentSection } from '../src/lib/record-index.ts';

const sections = (...tops) => tops.map(([id, top]) => ({ id, top }));
const read = sections(['a', -500], ['b', 80], ['c', 600]);

test('the section being read is the last one that reached the line', () => {
  assert.equal(currentSection(read, 150, false), 'b');
});

test('before any section reaches the line it is the first', () => {
  assert.equal(
    currentSection(sections(['a', 300], ['b', 600]), 150, false),
    'a',
  );
});

test('at the end of the page it is the last', () => {
  assert.equal(currentSection(read, 150, true), 'c');
});

test('of two sections side by side it is the first, unless the other was jumped to', () => {
  const pair = sections(['a', -500], ['b', 120], ['c', 120]);
  assert.equal(currentSection(pair, 150, false), 'b');
  assert.equal(currentSection(pair, 150, false, 'c'), 'c');
});

test('a section jumped to that cannot reach the line is the one at the end', () => {
  const end = sections(['a', -900], ['b', 300], ['c', 600]);
  assert.equal(currentSection(end, 150, true, 'b'), 'b');
  assert.equal(currentSection(read, 150, true, 'a'), 'c');
});

test('a page with no sections has none', () => {
  assert.equal(currentSection([], 150, true), null);
});
