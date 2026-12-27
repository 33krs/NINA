import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HISTORY_PAGE_SIZE,
  LOWER_ARCH,
  LOWER_PRIMARY_ARCH,
  TEETH,
  TOOTH_STATES,
  UPPER_ARCH,
  UPPER_PRIMARY_ARCH,
  historyPath,
  isOdontogramMissing,
  isVersionConflict,
  nextHistoryCursor,
  odontogramPath,
  readTeethStates,
  sameStates,
  saveFailureMessage,
  saveInput,
  setToothState,
  stateLabel,
  toothLabel,
  toothName,
  toothPosition,
} from '../src/lib/odontogram.ts';
import {
  ApiError,
  SessionUnavailableError,
  SubmissionUnconfirmedError,
} from '../src/lib/api-client.ts';

const PATIENT = '7d1c0a52-3f0e-4c1c-9d6f-0f5b1f0a9a11';

const apiError = (code, statusCode) =>
  new ApiError({ statusCode, code, message: code });

test('the chart has the 32 permanent and 20 primary teeth of the FDI numbering, each once', () => {
  assert.equal(TEETH.length, 52);
  assert.equal(new Set(TEETH).size, 52);
  assert.equal(TEETH.filter((code) => /^[1-4][1-8]$/.test(code)).length, 32);
  assert.equal(TEETH.filter((code) => /^[5-8][1-5]$/.test(code)).length, 20);
});

test('the primary arches read from the patient right to the patient left', () => {
  assert.equal(UPPER_PRIMARY_ARCH.join(' '), '55 54 53 52 51 61 62 63 64 65');
  assert.equal(LOWER_PRIMARY_ARCH.join(' '), '85 84 83 82 81 71 72 73 74 75');
});

test('the arches read from the patient right to the patient left', () => {
  assert.deepEqual(
    [...UPPER_ARCH],
    [
      '18',
      '17',
      '16',
      '15',
      '14',
      '13',
      '12',
      '11',
      '21',
      '22',
      '23',
      '24',
      '25',
      '26',
      '27',
      '28',
    ],
  );
  assert.deepEqual(
    [...LOWER_ARCH],
    [
      '48',
      '47',
      '46',
      '45',
      '44',
      '43',
      '42',
      '41',
      '31',
      '32',
      '33',
      '34',
      '35',
      '36',
      '37',
      '38',
    ],
  );
});

test('every tooth has its own cell, the primary rows between the permanent ones', () => {
  assert.deepEqual(toothPosition('18'), { column: 0, row: 0 });
  assert.deepEqual(toothPosition('11'), { column: 7, row: 0 });
  assert.deepEqual(toothPosition('21'), { column: 8, row: 0 });
  assert.deepEqual(toothPosition('28'), { column: 15, row: 0 });
  assert.deepEqual(toothPosition('48'), { column: 0, row: 3 });
  assert.deepEqual(toothPosition('41'), { column: 7, row: 3 });
  assert.deepEqual(toothPosition('31'), { column: 8, row: 3 });
  assert.deepEqual(toothPosition('38'), { column: 15, row: 3 });
  // Each primary tooth is in line with the permanent one that replaces it.
  for (const [primary, permanent] of [
    ['55', '15'],
    ['51', '11'],
    ['61', '21'],
    ['65', '25'],
    ['85', '45'],
    ['81', '41'],
    ['71', '31'],
    ['75', '35'],
  ])
    assert.equal(
      toothPosition(primary).column,
      toothPosition(permanent).column,
      primary,
    );
  assert.equal(toothPosition('55').row, 1);
  assert.equal(toothPosition('85').row, 2);
  const cells = new Set(
    TEETH.map((code) => {
      const { column, row } = toothPosition(code);
      return `${row}:${column}`;
    }),
  );
  assert.equal(cells.size, 52);
});

test('a tooth label names its number, its place and its state', () => {
  assert.equal(
    toothLabel('11', undefined),
    'Pieza 11, incisivo central superior derecho, sano',
  );
  assert.equal(
    toothLabel('26', 'caries'),
    'Pieza 26, primer molar superior izquierdo, caries',
  );
  assert.equal(
    toothLabel('38', 'missing'),
    'Pieza 38, tercer molar inferior izquierdo, ausente',
  );
  assert.equal(
    toothLabel('43', 'crown'),
    'Pieza 43, canino inferior derecho, corona',
  );
  assert.equal(
    toothLabel('45', 'restoration'),
    'Pieza 45, segundo premolar inferior derecho, obturación',
  );
});

test('a tooth name has its number and its place, and only real teeth have one', () => {
  assert.equal(toothName('18'), 'Pieza 18, tercer molar superior derecho');
  assert.equal(toothName('33'), 'Pieza 33, canino inferior izquierdo');
  assert.equal(
    toothName('55'),
    'Pieza 55, segundo molar temporal superior derecho',
  );
  assert.equal(
    toothName('61'),
    'Pieza 61, incisivo central temporal superior izquierdo',
  );
  assert.equal(
    toothName('74'),
    'Pieza 74, primer molar temporal inferior izquierdo',
  );
  assert.equal(toothName('83'), 'Pieza 83, canino temporal inferior derecho');
  assert.throws(() => toothName('56'), TypeError);
  assert.throws(() => toothName('19'), TypeError);
});

test('every state has a Spanish label and a missing one is healthy', () => {
  assert.deepEqual(
    [...TOOTH_STATES],
    ['caries', 'restoration', 'crown', 'missing'],
  );
  assert.equal(stateLabel('caries'), 'Caries');
  assert.equal(stateLabel('restoration'), 'Obturación');
  assert.equal(stateLabel('crown'), 'Corona');
  assert.equal(stateLabel('missing'), 'Ausente');
  assert.equal(stateLabel(undefined), 'Sano');
});

test('a stored chart of known teeth and states is read as it is', () => {
  const stored = {
    11: 'caries',
    26: 'restoration',
    48: 'missing',
    55: 'crown',
  };
  assert.deepEqual(readTeethStates(stored), {
    recognized: true,
    states: stored,
  });
  assert.deepEqual(readTeethStates({}), { recognized: true, states: {} });
});

test('anything else stored is not recognized and reads as an empty chart', () => {
  const stored = [
    null,
    undefined,
    'caries',
    7,
    true,
    [],
    ['11', 'caries'],
    { arbitrary: ['opaque', null, 1] },
    { 11: 'rotten' },
    { 11: { state: 'caries' } },
    { 99: 'caries' },
    { 56: 'caries' },
    { 11: 'caries', 12: null },
    { 11: 'caries', extra: 'caries' },
  ];
  for (const value of stored) {
    assert.deepEqual(
      readTeethStates(value),
      { recognized: false, states: {} },
      JSON.stringify(value),
    );
  }
});

test('setting a tooth returns a new chart in chart order and leaves the old one alone', () => {
  const before = { 26: 'caries' };
  const after = setToothState(before, '11', 'crown');
  assert.deepEqual(before, { 26: 'caries' });
  assert.deepEqual(after, { 11: 'crown', 26: 'caries' });
  assert.deepEqual(Object.keys(after), ['11', '26']);
  assert.deepEqual(
    Object.keys(setToothState({ 38: 'caries' }, '18', 'missing')),
    ['18', '38'],
  );
  assert.deepEqual(setToothState(after, '11', 'missing'), {
    11: 'missing',
    26: 'caries',
  });
});

test('choosing healthy removes the tooth from the chart', () => {
  assert.deepEqual(setToothState({ 11: 'crown', 26: 'caries' }, '11', null), {
    26: 'caries',
  });
  assert.deepEqual(setToothState({}, '11', null), {});
});

test('setting a code that is not a tooth is refused', () => {
  for (const code of ['', '10', '19', '56', '91', '99', 'x', '011']) {
    assert.throws(() => setToothState({}, code, 'caries'), TypeError, code);
  }
});

test('two charts are the same when they hold the same states, in any order', () => {
  assert.equal(sameStates({}, {}), true);
  assert.equal(
    sameStates({ 11: 'caries', 26: 'crown' }, { 26: 'crown', 11: 'caries' }),
    true,
  );
  assert.equal(sameStates({ 11: 'caries' }, { 11: 'crown' }), false);
  assert.equal(sameStates({ 11: 'caries' }, {}), false);
  assert.equal(sameStates({}, { 11: 'caries' }), false);
});

test('a save sends the chart and the version it was read at', () => {
  assert.deepEqual(saveInput({ 11: 'caries' }, 4), {
    teethStates: { 11: 'caries' },
    expectedVersion: 4,
  });
  assert.deepEqual(saveInput({}, 0), { teethStates: {}, expectedVersion: 0 });
});

test('paths name the patient and the history cursor', () => {
  assert.equal(odontogramPath(PATIENT), `/patients/${PATIENT}/odontogram`);
  assert.equal(odontogramPath('a/b c'), '/patients/a%2Fb%20c/odontogram');
  assert.equal(
    historyPath(PATIENT, {}),
    `/patients/${PATIENT}/odontogram/history`,
  );
  assert.equal(
    historyPath(PATIENT, { limit: 10 }),
    `/patients/${PATIENT}/odontogram/history?limit=10`,
  );
  assert.equal(
    historyPath(PATIENT, { limit: 10, beforeVersion: 5 }),
    `/patients/${PATIENT}/odontogram/history?limit=10&beforeVersion=5`,
  );
  assert.equal(
    historyPath(PATIENT, { beforeVersion: 0 }),
    `/patients/${PATIENT}/odontogram/history?beforeVersion=0`,
  );
});

test('the history asks for older versions only after a full page that did not reach version 0', () => {
  const page = (versions) => versions.map((version) => ({ version }));
  const full = Array.from({ length: HISTORY_PAGE_SIZE }, (_, i) => 30 - i);
  assert.equal(nextHistoryCursor(page(full)), 30 - HISTORY_PAGE_SIZE + 1);
  assert.equal(nextHistoryCursor(page(full.slice(0, -1))), undefined);
  assert.equal(nextHistoryCursor([]), undefined);
  const reachesBaseline = Array.from(
    { length: HISTORY_PAGE_SIZE },
    (_, i) => HISTORY_PAGE_SIZE - 1 - i,
  );
  assert.equal(nextHistoryCursor(page(reachesBaseline)), undefined);
});

test('a missing odontogram and a version conflict are told apart by status and code', () => {
  assert.equal(
    isOdontogramMissing(apiError('ODONTOGRAM_NOT_FOUND', 404)),
    true,
  );
  assert.equal(isOdontogramMissing(apiError('PATIENT_NOT_FOUND', 404)), false);
  assert.equal(isOdontogramMissing(new SessionUnavailableError()), false);
  assert.equal(isOdontogramMissing(null), false);
  assert.equal(
    isVersionConflict(apiError('ODONTOGRAM_VERSION_CONFLICT', 409)),
    true,
  );
  assert.equal(
    isVersionConflict(apiError('ODONTOGRAM_VERSION_CONFLICT', 400)),
    false,
  );
  assert.equal(isVersionConflict(apiError('CONFLICT', 409)), false);
  assert.equal(isVersionConflict(new SubmissionUnconfirmedError()), false);
});

test('each way a save can fail has its own message', () => {
  assert.match(
    saveFailureMessage(apiError('ODONTOGRAM_VERSION_CONFLICT', 409)),
    /cambió mientras lo editabas.*versión más reciente/,
  );
  assert.equal(
    saveFailureMessage(apiError('PATIENT_NOT_FOUND', 404)),
    'No se encontró el paciente.',
  );
  assert.match(
    saveFailureMessage(new SubmissionUnconfirmedError()),
    /No se pudo confirmar si el odontograma quedó guardado/,
  );
  assert.equal(
    saveFailureMessage(apiError('VALIDATION_FAILED', 400)),
    'No se pudo guardar el odontograma. Inténtalo de nuevo.',
  );
  assert.equal(
    saveFailureMessage(new SessionUnavailableError()),
    'No se pudo guardar el odontograma. Inténtalo de nuevo.',
  );
  assert.equal(
    saveFailureMessage('boom'),
    'No se pudo guardar el odontograma. Inténtalo de nuevo.',
  );
});
