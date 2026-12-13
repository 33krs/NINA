/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import Ajv from 'ajv';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RNI_PAYLOAD_SCHEMA, buildRniPayload } from './rni-payload';

// The schema lives in the documentation only, so the code is checked against
// exactly what the document promises.
const doc = readFileSync(
  join(__dirname, '../../../../../docs/rni-payload.md'),
  'utf8',
);
const block = (heading: string, fence: string) => {
  const section = doc.slice(doc.indexOf(heading));
  const match = section.match(
    new RegExp('```' + fence + '\\n([\\s\\S]*?)\\n```'),
  );
  if (!match) throw new Error(`no ${fence} block under ${heading}`);
  return JSON.parse(match[1]) as Record<string, unknown>;
};
const validate = new Ajv({ allErrors: true, strict: true }).compile(
  block('## JSON Schema', 'json'),
);

const immunization = {
  id: '0b6f8c1e-6a8e-4f7e-9d43-2c1a5e9b7f10',
  vaccineCode: 'practice-vaccine',
  dateAdministered: '2026-03-14',
};
const patient = {
  id: '7c1d2f9a-3b4e-4c5d-8e6f-9a0b1c2d3e4f',
  rut: '11111111-1',
  firstName: 'Ana',
  lastName: 'Muñoz',
  dateOfBirth: new Date('1990-05-20T00:00:00.000Z'),
};

describe('buildRniPayload', () => {
  it('builds the documented simulated structure', () => {
    expect(buildRniPayload(immunization, patient)).toEqual({
      schema: 'nina.rni-simulated/v1',
      simulated: true,
      immunization,
      patient: {
        id: patient.id,
        run: '11111111-1',
        firstName: 'Ana',
        lastName: 'Muñoz',
        dateOfBirth: '1990-05-20',
      },
    });
    expect(RNI_PAYLOAD_SCHEMA).toBe('nina.rni-simulated/v1');
  });

  it('writes the birth date as its UTC calendar date', () => {
    const late = {
      ...patient,
      dateOfBirth: new Date('1990-05-20T23:30:00.000-03:00'),
    };

    expect(buildRniPayload(immunization, late).patient.dateOfBirth).toBe(
      '1990-05-21',
    );
  });

  it('copies its inputs, so a later change to them does not reach the payload', () => {
    const source = { ...immunization };
    const payload = buildRniPayload(source, patient);
    source.vaccineCode = 'changed';

    expect(payload.immunization.vaccineCode).toBe('practice-vaccine');
  });
});

describe('the schema documented in docs/rni-payload.md', () => {
  it('accepts every built payload and the documented example', () => {
    expect(validate(buildRniPayload(immunization, patient))).toBe(true);
    expect(validate(block('## Example', 'text'))).toBe(true);
  });

  it.each([
    ['without simulated', (p: Record<string, unknown>) => delete p.simulated],
    [
      'with simulated false',
      (p: Record<string, unknown>) => (p.simulated = false),
    ],
    [
      'with another schema id',
      (p: Record<string, unknown>) => (p.schema = 'rni/v1'),
    ],
    ['with an extra field', (p: Record<string, unknown>) => (p.extra = 1)],
    [
      'with a date that is not YYYY-MM-DD',
      (p: Record<string, unknown>) =>
        ((p.immunization as Record<string, unknown>).dateAdministered =
          '14/03/2026'),
    ],
    [
      'with a vaccine code over 120 characters',
      (p: Record<string, unknown>) =>
        ((p.immunization as Record<string, unknown>).vaccineCode = 'x'.repeat(
          121,
        )),
    ],
    [
      'without the RUN',
      (p: Record<string, unknown>) =>
        delete (p.patient as Record<string, unknown>).run,
    ],
  ])('rejects a payload %s', (_name, change) => {
    const payload = JSON.parse(
      JSON.stringify(buildRniPayload(immunization, patient)),
    ) as Record<string, unknown>;
    change(payload);

    expect(validate(payload)).toBe(false);
  });
});
