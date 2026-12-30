/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import Ajv from 'ajv';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  RNI_PAYLOAD_SCHEMA,
  RNI_PAYLOAD_SCHEMA_V2,
  buildRniPayload,
} from './rni-payload';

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
const ajv = new Ajv({ allErrors: true, strict: true });
const validate = ajv.compile(block('## JSON Schema', 'json'));
const validateV2 = ajv.compile(block('## JSON Schema, version 2', 'json'));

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
  identificationType: 'RUN' as const,
  motherId: null,
  motherName: null,
  motherRut: null,
  foreignDocumentNumber: null,
  foreignDocumentCountry: null,
};
const MOTHER = '5e2b7a1c-0f3d-4b8a-9c6e-1d2f3a4b5c6d';
const newborn = {
  ...patient,
  rut: null,
  identificationType: 'NEWBORN_NO_RUN' as const,
  motherId: MOTHER,
  dateOfBirth: new Date('2026-03-01T00:00:00.000Z'),
};
const handwritten = {
  ...newborn,
  motherId: null,
  motherName: 'Rosa Quispe',
  motherRut: '22.222.222-2',
};
const foreigner = {
  ...patient,
  rut: null,
  identificationType: 'FOREIGN_NO_RUN' as const,
  foreignDocumentNumber: 'AB123456',
  foreignDocumentCountry: 'PE',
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

  it("serializes a RUN patient's payload exactly as version 1 always did, key order included", () => {
    expect(JSON.stringify(buildRniPayload(immunization, patient))).toBe(
      '{"schema":"nina.rni-simulated/v1","simulated":true,' +
        '"immunization":{"id":"0b6f8c1e-6a8e-4f7e-9d43-2c1a5e9b7f10","vaccineCode":"practice-vaccine","dateAdministered":"2026-03-14"},' +
        '"patient":{"id":"7c1d2f9a-3b4e-4c5d-8e6f-9a0b1c2d3e4f","run":"11111111-1","firstName":"Ana","lastName":"Muñoz","dateOfBirth":"1990-05-20"}}',
    );
  });

  it('builds version 2 for a newborn without RUN, identified by the mother', () => {
    expect(buildRniPayload(immunization, newborn)).toEqual({
      schema: 'nina.rni-simulated/v2',
      simulated: true,
      immunization,
      patient: {
        id: patient.id,
        identification: { type: 'NEWBORN_NO_RUN', motherId: MOTHER },
        firstName: 'Ana',
        lastName: 'Muñoz',
        dateOfBirth: '2026-03-01',
      },
    });
    expect(RNI_PAYLOAD_SCHEMA_V2).toBe('nina.rni-simulated/v2');
  });

  it('builds version 2 for a foreigner without RUN, identified by the document', () => {
    expect(buildRniPayload(immunization, foreigner).patient).toEqual({
      id: patient.id,
      identification: {
        type: 'FOREIGN_NO_RUN',
        documentNumber: 'AB123456',
        documentCountry: 'PE',
      },
      firstName: 'Ana',
      lastName: 'Muñoz',
      dateOfBirth: '1990-05-20',
    });
  });

  it('refuses a RUN patient without a RUT instead of building an empty RUN', () => {
    expect(() =>
      buildRniPayload(immunization, { ...patient, rut: null }),
    ).toThrow(/RUN patient without a RUT/);
  });

  it('copies its inputs, so a later change to them does not reach the payload', () => {
    const source = { ...immunization };
    const payload = buildRniPayload(source, patient);
    source.vaccineCode = 'changed';

    expect(payload.immunization.vaccineCode).toBe('practice-vaccine');
  });
});

describe('the version 2 schema documented in docs/rni-payload.md', () => {
  it('accepts the payloads of patients without RUN and the documented example', () => {
    expect(validateV2(buildRniPayload(immunization, newborn))).toBe(true);
    expect(validateV2(buildRniPayload(immunization, foreigner))).toBe(true);
    expect(validateV2(block('## Example, version 2', 'text'))).toBe(true);
  });

  it('rejects a version 1 payload, a RUN in version 2 and an identification of the wrong shape', () => {
    const v2 = () =>
      JSON.parse(JSON.stringify(buildRniPayload(immunization, newborn))) as {
        patient: Record<string, unknown>;
      };
    const withRun = v2();
    withRun.patient.run = '11111111-1';
    const mixed = v2();
    (mixed.patient.identification as Record<string, unknown>).documentNumber =
      'AB1';
    const lowerCountry = JSON.parse(
      JSON.stringify(buildRniPayload(immunization, foreigner)),
    ) as { patient: { identification: Record<string, unknown> } };
    lowerCountry.patient.identification.documentCountry = 'pe';

    expect(validateV2(buildRniPayload(immunization, patient))).toBe(false);
    expect(validateV2(withRun)).toBe(false);
    expect(validateV2(mixed)).toBe(false);
    expect(validateV2(lowerCountry)).toBe(false);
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

  it('identifies a newborn by a mother written by hand', () => {
    const payload = buildRniPayload(immunization, handwritten);

    expect(payload).toMatchObject({
      schema: RNI_PAYLOAD_SCHEMA_V2,
      patient: {
        identification: {
          type: 'NEWBORN_NO_RUN',
          motherName: 'Rosa Quispe',
          motherRut: '22.222.222-2',
        },
      },
    });
    expect(validateV2(payload)).toBe(true);
  });
});
