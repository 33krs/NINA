import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  liveQuery,
  matchingOptions,
  movedOption,
} from '../src/lib/live-search.ts';

test('a search runs from two letters on, without the spaces around it', () => {
  assert.equal(liveQuery(''), null);
  assert.equal(liveQuery('   '), null);
  assert.equal(liveQuery(' a '), null);
  assert.equal(liveQuery('ab'), 'ab');
  assert.equal(liveQuery('  ana pérez '), 'ana pérez');
});

test('an option matches when it holds every word, whatever case or accents', () => {
  const options = [
    ['1', 'Losartán 50 mg comprimidos'],
    ['2', 'Paracetamol 500 mg comprimidos'],
    ['3', 'Ácido acetilsalicílico 100 mg'],
  ];
  const ids = (text) => matchingOptions(options, text).map(([id]) => id);
  assert.deepEqual(ids(''), ['1', '2', '3']);
  assert.deepEqual(ids('LOSARTAN'), ['1']);
  assert.deepEqual(ids('comp 50'), ['1', '2']);
  assert.deepEqual(ids('acido'), ['3']);
  assert.deepEqual(ids('nada'), []);
});

test('the arrow keys go round the options', () => {
  assert.equal(movedOption(-1, 'ArrowDown', 3), 0);
  assert.equal(movedOption(2, 'ArrowDown', 3), 0);
  assert.equal(movedOption(-1, 'ArrowUp', 3), 2);
  assert.equal(movedOption(0, 'ArrowUp', 3), 2);
  assert.equal(movedOption(1, 'a', 3), 1);
  assert.equal(movedOption(-1, 'ArrowDown', 0), -1);
});
