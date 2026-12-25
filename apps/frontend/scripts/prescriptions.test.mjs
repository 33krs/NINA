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
  savePrescriptionFailureMessage,
  deliveryEventId,
  deliveryQuantity,
  dispenseFailureMessage,
  dispensingPath,
  pendingQuantity,
} from '../src/lib/prescriptions.ts';
import { queryKeys } from '../src/lib/query-keys.ts';

const line = (medicationId, quantity) => ({ medicationId, quantity });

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
    prescriptionInput('e1', [line('m1', ' 30 '), line('m2', '1000')]),
    {
      ok: true,
      input: {
        encounterId: 'e1',
        items: [
          { medicationId: 'm1', quantity: 30 },
          { medicationId: 'm2', quantity: 1000 },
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
  for (const quantity of ['', '0', '1001', '1.5', '-1', '1e2', 'diez'])
    assert.equal(
      error([line('m1', quantity)]),
      'Medicamento 1: la cantidad es un número entero de 1 a 1000.',
      quantity,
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
  assert.equal(prescriptionStatusLabel('ISSUED'), 'Emitida');
  assert.equal(prescriptionStatusLabel('DISPENSED'), 'Dispensada');
  assert.equal(prescriptionStatusLabel('CANCELLED'), 'Anulada');
  assert.equal(prescriptionStatusLabel('REJECTED'), 'Rechazada');
  assert.equal(prescriptionStatusLabel('CLOSED'), 'Cerrada');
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
  assert.equal(canCancelPrescription({ status: 'ISSUED' }, false), true);
  assert.equal(canCancelPrescription({ status: 'ISSUED' }, true), false);
  assert.equal(canCancelPrescription({ status: 'DISPENSED' }, false), false);
  assert.equal(canCancelPrescription({ status: 'CANCELLED' }, false), false);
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
  const issued = { status: 'ISSUED' };
  const line = { quantity: 10, deliveredQuantity: 4 };

  assert.equal(pendingQuantity(issued, line, false), 6);
  assert.equal(pendingQuantity(issued, line, true), 0);
  assert.equal(pendingQuantity({ status: 'CANCELLED' }, line, false), 0);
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

test('accepts a quantity between 1 and what is pending', () => {
  assert.deepEqual(deliveryQuantity(' 6 ', 6), { ok: true, quantity: 6 });
  for (const text of ['', '0', '7', '1.5', '-1', 'dos'])
    assert.deepEqual(deliveryQuantity(text, 6), {
      ok: false,
      error: 'La cantidad es un número entero de 1 a 6.',
    });
});

test('explains why a delivery was refused', () => {
  const refused = (code, status = 409) =>
    dispenseFailureMessage(
      new ApiError({ statusCode: status, code, message: 'x' }),
    );

  assert.match(refused('INSUFFICIENT_STOCK'), /No hay stock suficiente/);
  assert.match(refused('STOCK_RESERVED'), /reservado para otras recetas/);
  assert.match(refused('DISPENSING_EXCEEDS_PENDING'), /supera lo pendiente/);
  assert.match(refused('PRESCRIPTION_NOT_ISSUED'), /ya no está emitida/);
  assert.match(refused('DISPENSING_IN_PROGRESS'), /otra entrega en curso/);
  assert.match(
    refused('DISPENSING_SERVICE_UNAVAILABLE', 503),
    /no está disponible/,
  );
  assert.match(
    dispenseFailureMessage(new SubmissionUnconfirmedError()),
    /No se pudo confirmar si la entrega/,
  );
  assert.equal(
    dispenseFailureMessage(new Error()),
    'No se pudo registrar la entrega. Inténtalo de nuevo.',
  );
});

test('builds the dispensing path of an item', () => {
  assert.equal(
    dispensingPath('p 1', 'r', 'i'),
    '/patients/p%201/prescriptions/r/items/i/dispensings',
  );
});

test('repeats the event of a delivery that may already be recorded', () => {
  let next = 0;
  const sent = new Map();
  const event = (quantity, pending) =>
    deliveryEventId(sent, quantity, pending, () => `event-${++next}`);

  assert.equal(event(5, 10), 'event-1');
  assert.equal(event(6, 10), 'event-2');
  // Edited back to 5 while nothing shows as delivered: the same delivery.
  assert.equal(event(5, 10), 'event-1');
  // The list now shows a delivery, so 5 more is a new one.
  assert.equal(event(5, 5), 'event-3');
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
