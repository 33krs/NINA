import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  copiedLines,
  emptyPaperFields,
  paperFieldsFrom,
  paperLines,
  paperPrescriptionInput,
  paperPrescriptionPath,
  prescriptionDate,
} from '../src/lib/paper-prescription.ts';
import {
  emptyPrescriptionLine,
  prescriptionInput,
} from '../src/lib/prescriptions.ts';

const TODAY = '2026-12-25';
const COLD = { code: 'J00', name: 'Rinofaringitis aguda (resfriado común)' };
const BLOOD_PRESSURE = {
  code: 'I10',
  name: 'Hipertensión esencial (primaria)',
};

const line = {
  ...emptyPrescriptionLine(),
  medicationId: 'm1',
  dose: '1',
  every: '8',
  duration: '7',
};
const fields = (part = {}) => ({
  ...emptyPaperFields(TODAY),
  diagnosis: COLD,
  hasEncounter: false,
  origin: ' Hospital base ',
  ...part,
});
const validity = (validUntil = '2027-01-24') => ({
  type: 'MORBIDITY',
  validUntil,
});
const input = (part, until, lines = [line]) =>
  paperPrescriptionInput(fields(part), lines, validity(until), TODAY);

test('the registration starts today, with an encounter still to choose', () => {
  assert.deepEqual(emptyPaperFields(TODAY), {
    date: TODAY,
    diagnosis: null,
    hasEncounter: true,
    encounterId: '',
    origin: '',
    renalImpairment: false,
  });
  assert.equal(
    paperPrescriptionPath('p 1'),
    '/patients/p%201/prescriptions/paper',
  );
});

test('what is sent names the origin or the encounter, never both', () => {
  const items = prescriptionInput('e1', [line], validity(), TODAY).input.items;
  assert.deepEqual(input({ encounterId: 'left-over' }), {
    ok: true,
    input: {
      date: TODAY,
      type: 'MORBIDITY',
      validUntil: '2027-01-24',
      diagnosisCode: 'J00',
      origin: 'Hospital base',
      items,
    },
  });
  assert.deepEqual(input({ hasEncounter: true, encounterId: 'e1' }).input, {
    date: TODAY,
    type: 'MORBIDITY',
    validUntil: '2027-01-24',
    diagnosisCode: 'J00',
    encounterId: 'e1',
    items,
  });
});

test('what is missing or out of its limits is said first', () => {
  const error = (part, until, lines) => input(part, until, lines).error;
  assert.equal(error({ date: '' }), 'Escribe completa la fecha de la receta.');
  for (const date of ['2026-12-26', '2025-12-24'])
    assert.equal(
      error({ date }),
      'La fecha de la receta va desde hace 365 días hasta hoy.',
    );
  assert.equal(input({ date: '2025-12-25' }, TODAY).ok, true);
  assert.equal(error({ diagnosis: null }), 'Elige el diagnóstico.');
  assert.equal(
    error({ hasEncounter: true }),
    'Elige la atención de origen, o marca que no hay.',
  );
  assert.equal(error({ origin: '  ' }), 'Escribe el origen de la receta.');
  assert.equal(error({}, ''), 'Escribe completa la fecha de «Vigente hasta».');
  assert.equal(
    error({ date: '2026-11-01' }, '2026-12-01'),
    'La receta ya habría vencido: revisa su fecha o cambia «Vigente hasta».',
  );
  assert.equal(
    error({ date: '2026-12-01' }, '2027-12-02'),
    'La vigencia llega hasta 365 días después de la fecha de la receta.',
  );
  assert.equal(
    error({}, undefined, [{ ...line, medicationId: '' }]),
    'Medicamento 1: elige un medicamento.',
  );
});

test('a copy takes the diagnosis and origin of its source, dated today', () => {
  const source = {
    diagnosis: null,
    origin: null,
    encounterId: 'e1',
    renalImpairment: false,
    encounter: { id: 'e1', date: '2026-01-15T14:00:00.000Z', diagnosis: COLD },
  };
  assert.deepEqual(paperFieldsFrom(source, TODAY), {
    date: TODAY,
    diagnosis: COLD,
    hasEncounter: true,
    encounterId: 'e1',
    origin: '',
    renalImpairment: false,
  });
  // Its own diagnosis goes before the one of the encounter.
  assert.deepEqual(
    paperFieldsFrom({ ...source, diagnosis: BLOOD_PRESSURE }, TODAY).diagnosis,
    BLOOD_PRESSURE,
  );
  assert.deepEqual(
    paperFieldsFrom(
      {
        diagnosis: COLD,
        origin: 'Hospital base',
        encounterId: null,
        encounter: null,
        renalImpairment: false,
      },
      TODAY,
    ),
    {
      date: TODAY,
      diagnosis: COLD,
      hasEncounter: false,
      encounterId: '',
      origin: 'Hospital base',
      renalImpairment: false,
    },
  );
});

test('a copy fills a line per item and says what it cannot fill', () => {
  const item = (part) => ({
    medicationId: 'm1',
    medication: { name: 'Paracetamol' },
    quantity: 11,
    posology: {
      dose: 0.5,
      every: 8,
      everyUnit: 'HOUR',
      duration: 7,
      durationUnit: 'DAY',
    },
    instructions: 'Con las comidas',
    ...part,
  });
  const catalog = [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }];
  const { lines, notes } = copiedLines(
    [
      item(),
      item({
        medicationId: 'm2',
        quantity: 1,
        instructions: null,
        posology: {
          dose: 1,
          every: null,
          everyUnit: null,
          duration: 20,
          durationUnit: 'TIMES',
        },
      }),
      item({
        medicationId: 'm3',
        medication: { name: 'Losartán' },
        quantity: 30,
        posology: null,
        instructions: null,
      }),
      item({ medicationId: 'gone', medication: { name: 'Retirado' } }),
    ],
    catalog,
  );

  assert.deepEqual(lines[0], {
    medicationId: 'm1',
    dose: '0,5',
    every: '8',
    everyUnit: 'HOUR',
    duration: '7',
    durationUnit: 'DAY',
    units: null,
    instructions: 'Con las comidas',
  });
  // With "vez" the units corrected by hand are kept.
  assert.deepEqual(lines[1], {
    ...emptyPrescriptionLine(),
    medicationId: 'm2',
    dose: '1',
    duration: '20',
    durationUnit: 'TIMES',
    units: '1',
  });
  assert.deepEqual(lines[2], {
    ...emptyPrescriptionLine(),
    medicationId: 'm3',
  });
  assert.equal(lines[3].medicationId, '');
  assert.deepEqual(notes, [
    '«Losartán» se recetó sin posología (30 unidades): complétala.',
    '«Retirado» ya no se puede recetar: elige otro medicamento o quita la línea.',
  ]);
});

test('one typed from paper is said as such, by its day', () => {
  const paper = {
    date: '2026-12-01T03:00:00.000Z',
    paperRegisteredAt: '2026-12-25T15:30:00.000Z',
    diagnosis: COLD,
    origin: 'Hospital base',
  };
  assert.equal(prescriptionDate(paper), '01-12-2026');
  assert.deepEqual(paperLines(paper), [
    'Receta en papel, registrada el 25-12-2026',
    'Diagnóstico: J00 · Rinofaringitis aguda (resfriado común)',
    'Origen: Hospital base',
  ]);
  assert.deepEqual(paperLines({ ...paper, origin: null }), [
    'Receta en papel, registrada el 25-12-2026',
    'Diagnóstico: J00 · Rinofaringitis aguda (resfriado común)',
  ]);
  const written = { ...paper, paperRegisteredAt: null, diagnosis: null };
  assert.equal(prescriptionDate(written), '01-12-2026 00:00');
  assert.deepEqual(paperLines(written), []);
});

test('the renal condition is sent when checked, and copied with the rest', () => {
  assert.equal(input({ renalImpairment: true }).input.renalImpairment, true);
  assert.equal('renalImpairment' in input({}).input, false);
  const source = {
    diagnosis: COLD,
    origin: 'Hospital base',
    encounterId: null,
    encounter: null,
    renalImpairment: true,
  };
  assert.equal(paperFieldsFrom(source, TODAY).renalImpairment, true);
});
