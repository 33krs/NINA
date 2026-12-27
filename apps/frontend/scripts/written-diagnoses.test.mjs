import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDiagnosis,
  diagnosesProblem,
  diagnosisInputs,
  diagnosisKey,
  diagnosisLabel,
  makePrincipal,
  removeDiagnosis,
  sameDiagnoses,
  writtenDiagnosis,
} from '../src/lib/diagnoses.ts';
import { createHealthProblemInput } from '../src/lib/health-problems.ts';
import { updateEncounterInput } from '../src/lib/encounter-form.ts';
import {
  firstProblemErrors,
  primaryRecordInput,
} from '../src/lib/patient-background.ts';
import {
  emptyPaperFields,
  paperFieldsFrom,
  paperPrescriptionInput,
} from '../src/lib/paper-prescription.ts';
import { emptyPrescriptionLine } from '../src/lib/prescriptions.ts';

const WRITTEN = { code: null, name: 'Dolor de mochila' };
const BLOOD_PRESSURE = {
  code: 'I10',
  name: 'Hipertensión esencial (primaria)',
};

test('what is not in the list is offered as written', () => {
  assert.deepEqual(writtenDiagnosis('  Dolor   de mochila ', []), WRITTEN);
  assert.deepEqual(writtenDiagnosis('dolor', [BLOOD_PRESSURE]), {
    code: null,
    name: 'dolor',
  });
});

test('nothing is offered when the list has it, or it cannot be kept', () => {
  assert.equal(writtenDiagnosis('i10', [BLOOD_PRESSURE]), null);
  assert.equal(
    writtenDiagnosis(' hipertension esencial (PRIMARIA)', [BLOOD_PRESSURE]),
    null,
  );
  assert.equal(writtenDiagnosis('a', []), null);
  assert.equal(writtenDiagnosis('x'.repeat(201), []), null);
});

test('a written one is listed by what it says alone', () => {
  assert.equal(diagnosisLabel(WRITTEN), 'Dolor de mochila');
});

test('written ones are told apart by their text, whatever its case', () => {
  const list = addDiagnosis(addDiagnosis([], WRITTEN), {
    code: null,
    name: 'Mareo',
  });

  assert.equal(list.length, 2);
  assert.equal(
    addDiagnosis(list, { code: null, name: 'DOLOR DE MOCHILA' }).length,
    2,
  );
  assert.equal(diagnosesProblem(list), null);
  const marked = makePrincipal(list, diagnosisKey(list[1]));
  assert.deepEqual(
    marked.map(({ isPrincipal }) => isPrincipal),
    [false, true],
  );
  assert.equal(sameDiagnoses(list, marked), false);
  assert.deepEqual(
    removeDiagnosis(list, diagnosisKey(list[0])).map(({ name }) => name),
    ['Mareo'],
  );
  assert.deepEqual(diagnosisInputs(list), [
    { text: 'Dolor de mochila', isPrincipal: true },
    { text: 'Mareo', isPrincipal: false },
  ]);
});

test('a written pathology is sent as text, alone or with a new patient', () => {
  assert.deepEqual(
    createHealthProblemInput({ diagnosis: WRITTEN, startedOn: '' }),
    { text: 'Dolor de mochila' },
  );
  const problems = [
    { diagnosis: WRITTEN, startedOn: '' },
    { diagnosis: { code: null, name: 'Mareo' }, startedOn: '2999-01-01' },
  ];
  assert.deepEqual(
    Object.keys(firstProblemErrors(problems, { today: '2026-12-27' })),
    [diagnosisKey(problems[1].diagnosis)],
  );
  assert.deepEqual(primaryRecordInput({ familyHistory: [] }, [problems[0]]), {
    problems: [{ text: 'Dolor de mochila' }],
  });
});

test('a paper prescription sends a written diagnosis as its text', () => {
  const sent = paperPrescriptionInput(
    {
      ...emptyPaperFields('2026-12-25'),
      diagnosis: WRITTEN,
      hasEncounter: false,
      origin: 'Hospital base',
    },
    [
      {
        ...emptyPrescriptionLine(),
        medicationId: 'm1',
        dose: '1',
        every: '8',
        duration: '7',
      },
    ],
    { type: 'MORBIDITY', validUntil: '2027-01-24' },
    '2026-12-25',
  );

  assert.equal(sent.ok, true);
  assert.equal(sent.input.diagnosisText, 'Dolor de mochila');
  assert.equal('diagnosisCode' in sent.input, false);
});

// Kept as it was written, so writing it again in another case is a change.
test('an edit sends a written diagnosis whose case was corrected', () => {
  const initial = {
    status: 'IN_PROGRESS',
    symptoms: '',
    soapSubjective: 's',
    soapObjective: '',
    soapAssessment: '',
    soapPlan: '',
    diagnoses: [{ code: null, name: 'vih en estudio', isPrincipal: true }],
  };
  const removed = removeDiagnosis(
    initial.diagnoses,
    diagnosisKey(initial.diagnoses[0]),
  );
  const diagnoses = addDiagnosis(
    removed,
    writtenDiagnosis('VIH en estudio', []),
  );

  assert.deepEqual(updateEncounterInput({ ...initial, diagnoses }, initial), {
    ok: true,
    input: { diagnoses: [{ text: 'VIH en estudio', isPrincipal: true }] },
  });
});

test('copying a prescription keeps the written diagnosis of its encounter', () => {
  const fields = paperFieldsFrom(
    {
      diagnosis: null,
      origin: null,
      encounterId: 'e1',
      encounter: {
        id: 'e1',
        date: '',
        diagnosis: { code: null, name: 'Mareo' },
      },
      renalImpairment: false,
    },
    '2026-12-25',
  );
  const sent = paperPrescriptionInput(
    fields,
    [
      {
        ...emptyPrescriptionLine(),
        medicationId: 'm1',
        dose: '1',
        every: '8',
        duration: '7',
      },
    ],
    { type: 'MORBIDITY', validUntil: '2027-01-24' },
    '2026-12-25',
  );

  assert.equal(sent.ok, true);
  assert.equal(sent.input.diagnosisText, 'Mareo');
  assert.equal('diagnosisCode' in sent.input, false);
});
