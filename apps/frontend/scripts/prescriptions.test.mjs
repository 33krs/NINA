import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';
import { PASSIVE_REFUSAL_MESSAGE } from '../src/lib/patient-status.ts';
import {
  emptyPrescriptionLine,
  patientPrescriptionsPath,
  prescriptionInput,
  prescriptionItemLine,
  prescriptionStatusLabel,
  savePrescriptionFailureMessage,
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
