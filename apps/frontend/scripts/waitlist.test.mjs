import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';
import { PASSIVE_REFUSAL_MESSAGE } from '../src/lib/patient-status.ts';
import {
  addWaitlistFailureMessage,
  freedSlotNotice,
  removeWaitlistFailureMessage,
  waitingName,
  waitlistPath,
} from '../src/lib/waitlist.ts';

const entry = (lastName, status = 'ACTIVE') => ({
  id: lastName,
  professionalId: 'p 1',
  createdAt: '2026-01-05T12:00:00.000Z',
  patient: { id: lastName, firstName: 'Ana', lastName, status },
});
const refused = (statusCode, code) =>
  new ApiError({ statusCode, code, message: 'x' });

test('the list is asked for one professional', () => {
  assert.equal(waitlistPath('p 1'), '/waitlist?professionalId=p+1');
});

test('a waiting patient reads by name, a passive one marked', () => {
  assert.equal(waitingName(entry('Soto')), 'Soto, Ana');
  assert.equal(waitingName(entry('Soto', 'PASSIVE')), 'Soto, Ana (pasivo)');
});

test('a freed slot names who can take it, in order', () => {
  assert.equal(
    freedSlotNotice('05-01-2026 09:00', [
      entry('Soto'),
      entry('Rojas', 'PASSIVE'),
      entry('Vera'),
    ]),
    'Se liberó el horario del 05-01-2026 09:00. En lista de espera: Soto, Ana; Vera, Ana.',
  );
  // A passive patient cannot reserve, so alone it is nobody waiting.
  assert.equal(freedSlotNotice('x', [entry('Rojas', 'PASSIVE')]), null);
  assert.equal(freedSlotNotice('x', []), null);
});

test('each refusal says what to do', () => {
  assert.equal(
    addWaitlistFailureMessage(refused(409, 'WAITLIST_ENTRY_EXISTS')),
    'El paciente ya está en la lista de espera.',
  );
  assert.equal(
    addWaitlistFailureMessage(refused(409, 'PATIENT_PASSIVE')),
    PASSIVE_REFUSAL_MESSAGE,
  );
  assert.equal(
    addWaitlistFailureMessage(refused(404, 'PATIENT_NOT_FOUND')),
    'No se encontró el paciente.',
  );
  assert.match(
    addWaitlistFailureMessage(new SubmissionUnconfirmedError()),
    /No se pudo confirmar/,
  );
  assert.equal(
    removeWaitlistFailureMessage(refused(404, 'WAITLIST_ENTRY_NOT_FOUND')),
    'El paciente ya no estaba en la lista.',
  );
});
