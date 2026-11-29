import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  InvalidSimulationDataError,
  parseSimulatedPatients,
  parseSimulatedImmunizations,
} from '../src/lib/simulation-data.ts';

const patientId = randomUUID();
const otherId = randomUUID();

test('accepts only explicitly simulated patient responses and projects visible fields', () => {
  const result = parseSimulatedPatients({
    kind: 'simulation',
    patients: [
      {
        id: patientId,
        firstName: 'Synthetic',
        lastName: 'Practice',
        extra: 'not displayed',
      },
    ],
  });
  assert.deepEqual(result, [
    { id: patientId, firstName: 'Synthetic', lastName: 'Practice' },
  ]);
  assert.deepEqual(
    parseSimulatedPatients({ kind: 'simulation', patients: [] }),
    [],
  );
});

test('rejects missing labels and malformed patients without returning partial results', () => {
  for (const input of [
    null,
    {},
    { kind: 'official', patients: [] },
    {
      kind: 'simulation',
      patients: [
        { id: patientId, firstName: 'A', lastName: 'B' },
        { id: 'invalid', firstName: 'A', lastName: 'B' },
      ],
    },
  ]) {
    assert.throws(
      () => parseSimulatedPatients(input),
      InvalidSimulationDataError,
    );
  }
});

test('accepts only explicitly simulated immunizations for the selected patient', () => {
  const entry = {
    patientId,
    vaccineCode: 'practice',
    dateAdministered: '2026-01-01',
    kind: 'simulation',
    extra: 'not displayed',
  };
  assert.deepEqual(
    parseSimulatedImmunizations(
      { kind: 'simulation', immunizations: [entry] },
      patientId,
    ),
    [
      {
        patientId,
        vaccineCode: 'practice',
        dateAdministered: '2026-01-01',
        kind: 'simulation',
      },
    ],
  );
});

test('rejects wrong patient, wrong labels and malformed entries', () => {
  const good = {
    patientId,
    vaccineCode: 'practice',
    dateAdministered: '2026-01-01',
    kind: 'simulation',
  };
  for (const input of [
    { kind: 'official', immunizations: [good] },
    { kind: 'simulation', immunizations: [{ ...good, patientId: otherId }] },
    { kind: 'simulation', immunizations: [{ ...good, kind: 'official' }] },
    {
      kind: 'simulation',
      immunizations: [good, { ...good, vaccineCode: null }],
    },
  ]) {
    assert.throws(
      () => parseSimulatedImmunizations(input, patientId),
      InvalidSimulationDataError,
    );
  }
});

test('rejects invalid vaccine codes and calendar dates instead of displaying them as valid records', () => {
  const good = {
    patientId,
    vaccineCode: 'practice',
    dateAdministered: '2026-01-01',
    kind: 'simulation',
  };
  const badRecords = [
    { ...good, vaccineCode: '   ' },
    { ...good, vaccineCode: 'a'.repeat(121) },
    { ...good, vaccineCode: `bad${String.fromCharCode(10)}value` },
    { ...good, dateAdministered: 'not-a-date' },
    { ...good, dateAdministered: '2026-02-30' },
  ];
  for (const record of badRecords) {
    assert.throws(
      () =>
        parseSimulatedImmunizations(
          { kind: 'simulation', immunizations: [record] },
          patientId,
        ),
      InvalidSimulationDataError,
    );
  }
});
