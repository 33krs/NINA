import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';
import { PASSIVE_REFUSAL_MESSAGE } from '../src/lib/patient-status.ts';
import {
  canCancelPrescription,
  cancelPrescriptionFailureMessage,
  cancelPrescriptionPath,
  emptyPrescriptionLine,
  patientPrescriptionsPath,
  prescriptionInput,
  prescriptionItemLine,
  prescriptionStatusLabel,
  renalWarning,
  savePrescriptionFailureMessage,
  hasPendingDelivery,
  pendingQuantity,
  defaultValidUntil,
  prescriptionTypeLine,
  PRESCRIPTION_TYPE_GROUPS,
  newPrescriptionValidity,
  posologyLine,
  posologyTotal,
  lineTotal,
  deliveryUnits,
  deliveryLine,
  isSplitType,
  nextDispatchLine,
} from '../src/lib/prescriptions.ts';
import { queryKeys } from '../src/lib/query-keys.ts';

/** A line that adds up to `dose` units: that dose once. */
const line = (medicationId, dose, part = {}) => ({
  ...emptyPrescriptionLine(),
  medicationId,
  dose,
  every: '1',
  everyUnit: 'DAY',
  duration: '1',
  ...part,
});
const posology = (dose) => ({
  dose,
  every: 1,
  everyUnit: 'DAY',
  duration: 1,
  durationUnit: 'DAY',
});

test('the prescriptions of a patient are read a page at a time and cached under the patient', () => {
  assert.equal(
    patientPrescriptionsPath('p1', {}),
    '/patients/p1/prescriptions',
  );
  assert.equal(
    patientPrescriptionsPath('p1', { page: 2 }),
    '/patients/p1/prescriptions?page=2',
  );
  assert.deepEqual(
    queryKeys.prescriptions.forPatient('p1', { page: 2 }).slice(0, 3),
    [...queryKeys.prescriptions.all('p1')],
  );
  assert.deepEqual(queryKeys.prescriptions.all('p1'), [
    ...queryKeys.patients.detail('p1'),
    'prescriptions',
  ]);
});

test('a complete form becomes the body of the request, with numbers', () => {
  assert.deepEqual(
    prescriptionInput(
      'e1',
      [line('m1', ' 30 '), line('m2', '1000')],
      undefined,
      '2027-01-09',
    ),
    {
      ok: true,
      input: {
        encounterId: 'e1',
        type: 'MORBIDITY',
        validUntil: '2027-02-08',
        items: [
          { medicationId: 'm1', posology: posology(30) },
          { medicationId: 'm2', posology: posology(1000) },
        ],
      },
    },
  );
});

test('the form says the first line to correct', () => {
  const error = (lines) => prescriptionInput('e1', lines).error;
  assert.equal(
    error([emptyPrescriptionLine()]),
    'Medicamento 1: elige un medicamento.',
  );
  for (const dose of ['', '0', '1001', '0.125', '-1', '1e2', 'diez'])
    assert.equal(
      error([line('m1', dose)]),
      'Medicamento 1: la dosis es un número de 0,01 a 1000, con hasta dos decimales.',
      dose,
    );
  for (const every of ['', '0', '1001', '1,5'])
    assert.equal(
      error([line('m1', '1', { every })]),
      'Medicamento 1: «Cada» es un número entero de 1 a 1000.',
      every,
    );
  for (const duration of ['', '0', '1001', '1,5'])
    assert.equal(
      error([line('m1', '1', { duration })]),
      'Medicamento 1: «Por» es un número entero de 1 a 1000.',
      duration,
    );
  assert.equal(
    error([line('m1', '11', { duration: '100' })]),
    'Medicamento 1: el total recetado no puede pasar de 1000 unidades.',
  );
  assert.equal(
    error([line('m1', '1'), line('m1', '2')]),
    'Medicamento 2: ese medicamento ya está en la receta.',
  );
});

test('an item and a status are said in words', () => {
  const item = (quantity) => ({
    quantity,
    medication: { name: 'Paracetamol 500 mg' },
  });
  assert.equal(prescriptionItemLine(item(1)), 'Paracetamol 500 mg: 1 unidad');
  assert.equal(
    prescriptionItemLine(item(30)),
    'Paracetamol 500 mg: 30 unidades',
  );
  assert.equal(
    prescriptionItemLine({ ...item(30), unreservedQuantity: 10 }),
    'Paracetamol 500 mg: 30 unidades (sin stock reservado: 10)',
  );
  assert.equal(
    prescriptionItemLine({ ...item(30), unreservedQuantity: 0 }),
    'Paracetamol 500 mg: 30 unidades',
  );
  const label = (status, state = status) =>
    prescriptionStatusLabel({ status, state });
  assert.equal(label('ISSUED', 'TO_DISPATCH'), 'Emitida');
  assert.equal(label('ISSUED', 'EXPIRED'), 'Caducada');
  assert.equal(label('DISPENSED'), 'Dispensada');
  assert.equal(label('CANCELLED'), 'Anulada');
  assert.equal(label('REJECTED'), 'Rechazada');
  assert.equal(label('CLOSED'), 'Cerrada');
});

test('a refused or unconfirmed save says what happened', () => {
  const refused = (status, code) =>
    savePrescriptionFailureMessage(
      new ApiError({ statusCode: status, code, message: 'x' }),
    );
  assert.equal(
    refused(409, 'ENCOUNTER_COMPLETED'),
    'El encuentro está completado: ya no admite recetas.',
  );
  assert.equal(
    refused(409, 'MEDICATION_DEPLETED'),
    'Un medicamento de la receta está agotado: quítalo o reemplázalo.',
  );
  assert.equal(refused(409, 'PATIENT_PASSIVE'), PASSIVE_REFUSAL_MESSAGE);
  assert.equal(
    refused(400, 'VALIDATION_FAILED'),
    'Revisa la receta e inténtalo de nuevo.',
  );
  assert.match(
    savePrescriptionFailureMessage(new SubmissionUnconfirmedError()),
    /No se pudo confirmar/,
  );
});

test('only an issued prescription of an active patient can be cancelled', () => {
  assert.equal(
    cancelPrescriptionPath('p 1', 'r1'),
    '/patients/p%201/prescriptions/r1/cancel',
  );
  const cancellable = (state, passive = false) =>
    canCancelPrescription({ state }, passive);
  assert.equal(cancellable('TO_DISPATCH'), true);
  assert.equal(cancellable('PARTIAL'), true);
  assert.equal(cancellable('TO_DISPATCH', true), false);
  assert.equal(cancellable('DISPENSED'), false);
  assert.equal(cancellable('CANCELLED'), false);
  assert.equal(cancellable('EXPIRED'), false);
});

test('a refused or unconfirmed cancellation says what happened', () => {
  const refused = (status, code) =>
    cancelPrescriptionFailureMessage(
      new ApiError({ statusCode: status, code, message: 'x' }),
    );
  assert.equal(
    refused(409, 'PRESCRIPTION_NOT_ISSUED'),
    'La receta ya no está emitida: no se puede anular.',
  );
  assert.equal(
    refused(404, 'PRESCRIPTION_NOT_FOUND'),
    'No se encontró la receta.',
  );
  assert.equal(
    cancelPrescriptionFailureMessage(new SubmissionUnconfirmedError()),
    'No se pudo confirmar si la receta quedó anulada. Revisa la lista antes de intentarlo de nuevo.',
  );
  assert.equal(
    refused(500, 'INTERNAL_ERROR'),
    'No se pudo anular la receta. Inténtalo de nuevo.',
  );
});

test('offers to deliver what is pending of an issued prescription', () => {
  const issued = { state: 'PARTIAL' };
  const line = { quantity: 10, deliveredQuantity: 4 };

  assert.equal(pendingQuantity(issued, line, false), 6);
  assert.equal(pendingQuantity(issued, line, true), 0);
  assert.equal(pendingQuantity({ state: 'CANCELLED' }, line, false), 0);
  assert.equal(pendingQuantity({ state: 'EXPIRED' }, line, false), 0);
  assert.equal(
    pendingQuantity(issued, { quantity: 10, deliveredQuantity: 10 }, false),
    0,
  );
});

test('says on each line what was already delivered', () => {
  const line = prescriptionItemLine({
    medication: { code: 'X', name: 'Paracetamol' },
    quantity: 10,
    deliveredQuantity: 4,
    unreservedQuantity: 0,
  });

  assert.equal(line, 'Paracetamol: 10 unidades (entregadas: 4)');
});

test('a prescription is offered to dispatch while a line has units pending', () => {
  const done = { quantity: 2, deliveredQuantity: 2 };
  const open = { quantity: 2, deliveredQuantity: 1 };
  const offered = (state, items, passive = false) =>
    hasPendingDelivery({ state, items }, passive);

  assert.equal(offered('PARTIAL', [done, open]), true);
  assert.equal(offered('TO_DISPATCH', [done]), false);
  assert.equal(offered('PARTIAL', [open], true), false);
  assert.equal(offered('REJECTED', [open]), false);
  assert.equal(offered('EXPIRED', [open]), false);
});

test('names the depleted medications of a refused prescription', () => {
  const error = new ApiError({
    statusCode: 409,
    code: 'MEDICATION_DEPLETED',
    message: 'x',
  });

  assert.equal(
    savePrescriptionFailureMessage(error, ['Ibuprofeno', 'Paracetamol']),
    'Agotado: Ibuprofeno, Paracetamol. Quítalo o reemplázalo.',
  );
  assert.equal(
    savePrescriptionFailureMessage(error, []),
    'Un medicamento de la receta está agotado: quítalo o reemplázalo.',
  );
});

test('the types are the standard and split ones of RAYEN', () => {
  assert.deepEqual(
    PRESCRIPTION_TYPE_GROUPS.map(({ group, types }) => [
      group,
      types.map(([, label]) => label),
    ]),
    [
      ['Estándar', ['Morbilidad', 'Maternal', 'Odontológica']],
      ['Parcializada', ['Crónico', 'Controlada', 'Paternidad Responsable']],
    ],
  );
  assert.equal(defaultValidUntil('MORBIDITY', '2027-01-09'), '2027-02-08');
  assert.equal(defaultValidUntil('CHRONIC', '2027-01-09'), '2027-07-08');
});

test('a prescription says its type and until when it is valid', () => {
  assert.equal(
    prescriptionTypeLine({ type: 'CHRONIC', validUntil: '2027-07-08' }),
    'Crónico · vigente hasta 08-07-2027',
  );
  assert.equal(prescriptionTypeLine({ type: null, validUntil: null }), null);
});

test('the form sends the last day it shows, within a year from today', () => {
  const send = (validUntil) =>
    prescriptionInput(
      'e1',
      [line('m1', '1')],
      { type: 'CONTROLLED', validUntil },
      '2027-01-09',
    );

  assert.equal(send('2027-07-08').input.type, 'CONTROLLED');
  assert.equal(send('2027-07-08').input.validUntil, '2027-07-08');
  assert.equal(send('2027-01-09').input.validUntil, '2027-01-09');
  assert.equal(send('2028-01-09').input.validUntil, '2028-01-09');
  for (const outside of ['2027-01-08', '2028-01-10'])
    assert.equal(
      send(outside).error,
      'La vigencia va desde hoy hasta 365 días más.',
    );
});

test('a half typed last day is asked for, never replaced', () => {
  const result = prescriptionInput(
    'e1',
    [line('m1', '1')],
    { type: 'CHRONIC', validUntil: '' },
    '2027-01-09',
  );

  assert.equal(result.error, 'Escribe completa la fecha de «Vigente hasta».');
});

test('a new form offers the last day its type gives', () => {
  assert.deepEqual(newPrescriptionValidity('2027-01-09'), {
    type: 'MORBIDITY',
    validUntil: '2027-02-08',
  });
  assert.deepEqual(newPrescriptionValidity('2027-01-09', 'CHRONIC'), {
    type: 'CHRONIC',
    validUntil: '2027-07-08',
  });
});

test('says that an expired prescription cannot be cancelled', () => {
  assert.equal(
    cancelPrescriptionFailureMessage(
      new ApiError({
        statusCode: 409,
        code: 'PRESCRIPTION_EXPIRED',
        message: 'x',
      }),
    ),
    'La receta caducó: no se puede anular.',
  );
});

test('the total is computed as the API computes it', () => {
  const of = (dose, every, everyUnit, duration, durationUnit) =>
    posologyTotal({ dose, every, everyUnit, duration, durationUnit });

  assert.equal(of(1, 8, 'HOUR', 7, 'DAY'), 21);
  assert.equal(of(0.5, 12, 'HOUR', 30, 'DAY'), 30);
  assert.equal(of(1, 30, 'MINUTE', 2, 'HOUR'), 4);
  assert.equal(of(1, 1, 'DAY', 1, 'MONTH'), 30);
  assert.equal(of(1, 1, 'WEEK', 10, 'DAY'), 2);
  assert.equal(of(2, 1, 'MONTH', 7, 'DAY'), 2);
  assert.equal(of(0.5, 1, 'DAY', 3, 'DAY'), 2);
  assert.equal(of(0.07, 1, 'DAY', 100, 'DAY'), 7);
  assert.equal(
    posologyTotal({ dose: 1, duration: 3, durationUnit: 'TIMES' }),
    3,
  );
});

test('a line shows its total once it says enough', () => {
  assert.equal(
    lineTotal(
      line('', '0,5', { every: '12', everyUnit: 'HOUR', duration: '30' }),
    ),
    30,
  );
  assert.equal(lineTotal(line('m1', '1', { duration: '' })), null);
  assert.equal(lineTotal(emptyPrescriptionLine()), null);
});

test('the form sends a comma dose, "vez" without "cada" and trimmed instructions', () => {
  const { input } = prescriptionInput('e1', [
    line('m1', '0,5', {
      every: '12',
      everyUnit: 'HOUR',
      duration: '30',
      instructions: '  Con las comidas ',
    }),
    // What "cada" held is not sent once "vez" is chosen.
    line('m2', '1', {
      durationUnit: 'TIMES',
      duration: '3',
      instructions: ' ',
    }),
  ]);

  assert.deepEqual(input.items, [
    {
      medicationId: 'm1',
      posology: {
        dose: 0.5,
        every: 12,
        everyUnit: 'HOUR',
        duration: 30,
        durationUnit: 'DAY',
      },
      instructions: 'Con las comidas',
    },
    {
      medicationId: 'm2',
      posology: { dose: 1, duration: 3, durationUnit: 'TIMES' },
    },
  ]);
});

test('a posology is read back as a sentence', () => {
  const say = (posology, instructions = null) =>
    posologyLine({ posology, instructions });
  const every = {
    dose: 0.5,
    every: 12,
    everyUnit: 'HOUR',
    duration: 1,
    durationUnit: 'MONTH',
  };
  const times = {
    dose: 1,
    every: null,
    everyUnit: null,
    duration: 3,
    durationUnit: 'TIMES',
  };

  assert.equal(say(every), '0,5 cada 12 horas por 1 mes');
  assert.equal(say(times), '1 por 3 veces');
  assert.equal(
    say(times, 'En la noche'),
    '1 por 3 veces · Indicaciones: En la noche',
  );
  assert.equal(say(null, 'En la noche'), 'Indicaciones: En la noche');
  assert.equal(say(null), null);
});

test('the total does not drift with decimals that float badly', () => {
  const vez = (dose, duration) =>
    posologyTotal({ dose, duration, durationUnit: 'TIMES' });

  assert.equal(vez(0.29, 100), 29);
  assert.equal(vez(0.57, 100), 57);
  assert.equal(vez(1.1, 10), 11);
  assert.equal(vez(1.01, 990), 1000);
  assert.equal(vez(1.02, 981), 1001);
});

const vez = (dose, duration, units = null) =>
  line('m1', dose, { durationUnit: 'TIMES', duration, units });

test('with "vez" the units to hand over are the total unless typed', () => {
  const items = (given) => prescriptionInput('e1', [given]).input.items[0];

  assert.equal(emptyPrescriptionLine().units, null);
  assert.equal('quantity' in items(vez('1', '20')), false);
  assert.equal(items(vez('1', '20', ' 1 ')).quantity, 1);
  // What adds up to too many is fine once fewer units are typed.
  assert.equal(items(vez('100', '20', '2')).quantity, 2);
  // Units typed for "vez" are not sent once a time is chosen again.
  assert.equal('quantity' in items(line('m1', '1', { units: '7' })), false);
});

test('a cleared or wrong number of units is asked for, never replaced', () => {
  for (const units of ['', '0', '1001', '1,5'])
    assert.equal(
      prescriptionInput('e1', [vez('1', '20', units)]).error,
      'Medicamento 1: «Unidades a entregar» es un número entero de 1 a 1000.',
      units,
    );
});

test('a split prescription says what each delivery takes, as the API does', () => {
  const twice = {
    dose: 1,
    every: 12,
    everyUnit: 'HOUR',
    duration: 6,
    durationUnit: 'MONTH',
  };

  assert.deepEqual(['MORBIDITY', 'MATERNAL', 'DENTAL'].map(isSplitType), [
    false,
    false,
    false,
  ]);
  assert.deepEqual(
    ['CHRONIC', 'CONTROLLED', 'RESPONSIBLE_PARENTHOOD'].map(isSplitType),
    [true, true, true],
  );
  assert.equal(deliveryUnits(twice, 360), 60);
  assert.equal(deliveryUnits({ ...twice, dose: 0.25 }, 90), 15);
  assert.equal(deliveryUnits(twice, 60), null);
  assert.equal(
    deliveryUnits({ dose: 1, duration: 90, durationUnit: 'TIMES' }, 90),
    null,
  );
  assert.equal(deliveryLine(60), 'Se entregan 60 unidades cada 30 días');
  assert.equal(deliveryLine(1), 'Se entrega 1 unidad cada 30 días');
  assert.equal(deliveryLine(null), null);
  assert.equal(
    nextDispatchLine({ nextDispatchDate: '2027-01-24' }),
    'Próximo despacho: 24-01-2027',
  );
  assert.equal(nextDispatchLine({ nextDispatchDate: null }), null);
});

test('an external prescription is told apart and can only be cancelled', () => {
  const inForce = { status: 'ISSUED', state: 'EXTERNAL' };
  assert.equal(prescriptionStatusLabel(inForce), 'Externa');
  assert.equal(
    prescriptionStatusLabel({ status: 'CANCELLED', state: 'CANCELLED' }),
    'Anulada',
  );
  assert.equal(canCancelPrescription(inForce, false), true);
  assert.equal(canCancelPrescription(inForce, true), false);
  const items = [{ quantity: 5, deliveredQuantity: 0 }];
  assert.equal(hasPendingDelivery({ ...inForce, items }, false), false);
});

test('a renal precaution is said only of a patient with renal problems', () => {
  const marked = { name: 'Metformina', renalPrecaution: true };
  const plain = { name: 'Paracetamol', renalPrecaution: false };
  assert.equal(
    renalWarning(true, [plain, marked, { ...marked, name: 'Ketoprofeno' }]),
    'Precaución renal: Metformina, Ketoprofeno.',
  );
  assert.equal(renalWarning(true, [plain]), null);
  assert.equal(renalWarning(false, [marked]), null);
});
