import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  professionalFailureMessage,
  professionalInput,
  professionalLabel,
} from '../src/lib/professionals.ts';
import { ApiError } from '../src/lib/api-client.ts';

const ANA = {
  id: 'p1',
  name: 'Ana Soto',
  profession: 'NURSE',
  specialty: null,
  isActive: true,
};
const draft = (part = {}) => ({
  name: 'Ana Soto',
  profession: 'NURSE',
  specialty: '',
  isActive: true,
  ...part,
});

test('a professional reads with the specialty, or else the profession', () => {
  assert.equal(professionalLabel(ANA), 'Ana Soto · Enfermería');
  assert.equal(
    professionalLabel({ ...ANA, specialty: 'Pediatría' }),
    'Ana Soto · Pediatría',
  );
});

test('a new professional needs a name and a profession', () => {
  assert.deepEqual(professionalInput(draft({ name: ' Ana Soto ' })), {
    ok: true,
    input: { name: 'Ana Soto', profession: 'NURSE', specialty: null },
  });
  assert.equal(professionalInput(draft({ name: ' ' })).ok, false);
  assert.equal(professionalInput(draft({ profession: '' })).ok, false);
});

test('an edit sends only what changed', () => {
  assert.deepEqual(professionalInput(draft({ isActive: false }), ANA), {
    ok: true,
    input: { isActive: false },
  });
  assert.deepEqual(
    professionalInput(draft(), { ...ANA, specialty: 'Pediatría' }),
    { ok: true, input: { specialty: null } },
  );
  assert.equal(professionalInput(draft(), ANA).ok, false);
});

test('a professional that is gone is told as such', () => {
  assert.match(
    professionalFailureMessage(
      new ApiError({
        statusCode: 404,
        code: 'PROFESSIONAL_NOT_FOUND',
        message: 'x',
      }),
    ),
    /ya no existe/,
  );
});
