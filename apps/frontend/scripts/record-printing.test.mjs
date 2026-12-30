/* global URLSearchParams */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RECORD_SECTIONS,
  personalRows,
  readRecord,
  recordDocument,
} from '../src/lib/record-printing.ts';

const now = new Date('2026-03-10T15:00:00.000Z');
const every = new Set(RECORD_SECTIONS.map(([key]) => key));

const patient = {
  id: 'p',
  identificationType: 'RUT',
  rut: '30.000.000-0',
  motherId: null,
  motherName: null,
  motherRut: null,
  foreignDocumentNumber: null,
  foreignDocumentCountry: null,
  sex: 'FEMALE',
  healthInsurance: null,
  fonasaTier: null,
  gestationalWeeksAtBirth: null,
  gestationalDaysAtBirth: null,
  birthWeightGrams: null,
  firstName: 'Ada',
  lastName: 'Lovelace',
  dateOfBirth: '1960-05-02T00:00:00.000Z',
  familyId: null,
  status: 'ACTIVE',
  statusChangedAt: null,
  family: null,
};

const empty = {
  background: {
    allergies: null,
    familyHistory: [],
    version: 0,
    updatedAt: null,
    updatedBy: null,
  },
  problems: {
    items: [],
    risk: { level: 'G0', conditions: [] },
    ges: { guarantees: [] },
  },
  appointments: [],
  encounters: [],
  vitalSigns: [],
  controls: [],
  prescriptions: [],
  immunizations: [],
  assignedVaccines: [],
  schedule: { applies: false, premature: false, doses: [] },
  supervision: { applies: false, controls: [] },
};

const section = (document, title) =>
  document.sections.find((found) => found.title === title);
const text = (document, title) =>
  JSON.stringify(section(document, title).entries);

test('the record is headed by who it is of, on every page too', () => {
  const document = recordDocument(patient, every, empty, now);
  assert.equal(document.title, 'Ficha clínica');
  assert.equal(document.running, 'Lovelace, Ada · RUT 30.000.000-0');
  assert.deepEqual(document.fields, [
    ['Paciente', 'Lovelace, Ada'],
    ['Identificación', 'RUT 30.000.000-0'],
    ['Edad', '65 años'],
  ]);
  assert.deepEqual(
    document.sections.map((found) => found.title),
    RECORD_SECTIONS.map(([, title]) => title),
  );
});

test('only the sections chosen are printed, in the order of the record', () => {
  const document = recordDocument(
    patient,
    new Set(['immunizations', 'personal']),
    empty,
    now,
  );
  assert.deepEqual(
    document.sections.map((found) => found.title),
    ['Datos personales', 'Inmunizaciones'],
  );
});

test('an empty section says so', () => {
  const document = recordDocument(patient, every, empty, now);
  for (const [title, said] of [
    ['Citas', 'Sin citas registradas.'],
    ['Historial de encuentros', 'Sin encuentros registrados.'],
    ['Signos vitales', 'Sin signos vitales registrados.'],
    ['Controles de salud', 'Sin controles de salud registrados.'],
    ['Recetas', 'Sin recetas registradas.'],
    ['Inmunizaciones', 'Sin inmunizaciones registradas.'],
    ['Calendario de vacunación', 'No corresponde por la edad del paciente.'],
    [
      'Calendario de controles de salud',
      'No corresponde por la edad del paciente.',
    ],
    ['Familia', 'Sin familia asignada.'],
  ]) {
    assert.equal(section(document, title).entries.length, 0, title);
    assert.equal(section(document, title).empty, said);
  }
  // The risk is still said of a patient with no problems.
  assert.match(text(document, 'Patologías'), /Riesgo G0/);
  assert.match(text(document, 'Patologías'), /Sin patologías registradas\./);
  assert.match(text(document, 'Antecedentes'), /Sin registrar/);
});

test('the personal data are the same rows the record shows', () => {
  const rows = personalRows(
    { ...patient, motherName: 'Eva', motherRut: '1-9' },
    now,
  );
  assert.deepEqual(
    rows.map(([label]) => label),
    [
      'Identificación',
      'Nombres',
      'Apellidos',
      'Fecha de nacimiento',
      'Sexo',
      'Previsión',
      'Madre',
      'Estado',
    ],
  );
  const document = recordDocument(patient, every, empty, now);
  assert.deepEqual(
    section(document, 'Datos personales').entries[0].fields,
    personalRows(patient, now),
  );
});

test('what was recorded is printed in its section', () => {
  const document = recordDocument(
    {
      ...patient,
      family: { code: 'F-1', address: 'Calle 1', socialRiskLevel: 2 },
    },
    every,
    {
      ...empty,
      background: {
        ...empty.background,
        allergies: 'Penicilina',
      },
      problems: {
        items: [
          {
            id: 'h1',
            code: 'E11.9',
            name: 'Diabetes tipo 2',
            status: 'ACTIVE',
            startedOn: '2020-01-05',
            resolvedOn: null,
          },
          {
            id: 'h2',
            code: null,
            name: 'Tos crónica',
            status: 'RESOLVED',
            startedOn: '2019-01-05',
            resolvedOn: '2019-03-01',
          },
        ],
        risk: {
          level: 'G1',
          conditions: [{ code: 'E11.9', name: 'Diabetes tipo 2' }],
        },
        ges: {
          guarantees: [{ code: 'E11.9', gesProblem: 'Diabetes mellitus 2' }],
        },
      },
      appointments: [
        { id: 'a', startTime: '2026-03-02T15:30:00.000Z', status: 'PENDING' },
      ],
      encounters: [
        {
          id: 'e',
          date: '2026-03-02T15:30:00.000Z',
          status: 'COMPLETED',
          symptoms: 'Cefalea',
          soapSubjective: null,
          soapObjective: null,
          soapAssessment: null,
          soapPlan: 'Reposo',
          diagnoses: [],
        },
      ],
      vitalSigns: [
        {
          id: 'v',
          recordedAt: '2026-03-02T15:30:00.000Z',
          encounterId: 'e',
          systolicMmHg: null,
          diastolicMmHg: null,
          heartRateBpm: null,
          respiratoryRatePerMin: null,
          temperatureC: null,
          temperatureSite: null,
          oxygenSaturationPct: null,
          capillaryGlucoseMgDl: null,
          weightKg: 70,
          heightCm: 170,
          headCircumferenceCm: 40,
          bmi: 24.2,
          waistCm: null,
          painScale: null,
          alerts: [],
        },
      ],
      controls: [
        {
          id: 'c',
          encounterId: null,
          recordedAt: '2026-03-02T15:30:00.000Z',
          definitionId: 'd',
          title: 'Control cardiovascular',
          score: null,
          fields: [{ key: 'smokes', label: 'Fuma', type: 'boolean' }],
          answers: { smokes: false },
        },
      ],
      immunizations: [
        {
          id: 'i',
          vaccineCode: 'MMR',
          vaccineName: 'Tres Vírica',
          dateAdministered: '2026-01-02',
        },
      ],
      assignedVaccines: [
        {
          id: 'a',
          vaccineCode: 'HPV',
          vaccineName: 'Virus papiloma humano (VPH)',
          plannedOn: '2026-04-05',
        },
      ],
    },
    now,
  );
  assert.match(text(document, 'Antecedentes'), /Penicilina/);
  const problems = text(document, 'Patologías');
  assert.match(problems, /Riesgo G1/);
  assert.match(problems, /Activa · Desde 05-01-2020/);
  assert.match(problems, /Garantía GES: Diabetes mellitus 2/);
  assert.match(problems, /Resuelta · Desde 05-01-2019/);
  assert.match(text(document, 'Citas'), /02-03-2026 12:30 · Pendiente/);
  assert.deepEqual(
    section(document, 'Historial de encuentros').entries[0].fields,
    [
      ['Síntomas', 'Cefalea'],
      ['Plan', 'Reposo'],
    ],
  );
  const signs = section(document, 'Signos vitales').entries[0];
  assert.equal(signs.heading, '02-03-2026 12:30 · En encuentro');
  assert.match(signs.lines[0], /Perímetro craneano 40 cm · IMC 24,2/);
  const control = section(document, 'Controles de salud').entries[0];
  assert.equal(control.heading, '02-03-2026 12:30 · Control cardiovascular');
  assert.deepEqual(control.fields, [['Fuma', 'No']]);
  assert.match(text(document, 'Inmunizaciones'), /Tres Vírica · 02-01-2026/);
  assert.match(
    text(document, 'Inmunizaciones'),
    /Pendiente: Virus papiloma humano \(VPH\) · Prevista el 05-04-2026/,
  );
  assert.deepEqual(section(document, 'Familia').entries[0].fields, [
    ['Código', 'F-1'],
    ['Dirección', 'Calle 1'],
    ['Riesgo social', '2'],
  ]);
});

test('a prescription is printed with its articles and why it was closed', () => {
  const document = recordDocument(
    patient,
    new Set(['prescriptions']),
    {
      prescriptions: [
        {
          id: 'r',
          number: 9,
          external: false,
          status: 'CLOSED',
          state: 'CLOSED',
          type: null,
          validUntil: null,
          date: '2026-03-02T15:30:00.000Z',
          paperRegisteredAt: null,
          diagnosis: null,
          origin: null,
          renalImpairment: false,
          nextDispatchDate: null,
          closureReason: 'Cambio de tratamiento',
          items: [
            {
              id: 'i1',
              quantity: 21,
              deliveredQuantity: 0,
              unreservedQuantity: 0,
              posology: null,
              instructions: 'Con comida',
              deliveryQuantity: null,
              medication: { code: 'PAR', name: 'Paracetamol' },
            },
          ],
        },
      ],
    },
    now,
  );
  const [entry] = section(document, 'Recetas').entries;
  assert.match(entry.heading, /^Receta N\.º 9 · 02-03-2026 12:30 · /);
  assert.match(entry.lines.join('\n'), /Paracetamol: 21 unidades/);
  assert.match(entry.lines.join('\n'), /Con comida/);
  assert.equal(entry.lines.at(-1), 'Motivo: Cambio de tratamiento');
});

/** An API whose lists come in pages of one. */
function fakeClient(lists, { fail } = {}) {
  const asked = [];
  const answer = (path) => {
    asked.push(path);
    if (fail && path.includes(fail)) throw new Error('down');
  };
  return {
    asked,
    get: async (path) => {
      answer(path);
      return { path };
    },
    getPage: async (path) => {
      answer(path);
      const [base, query] = path.split('?');
      const page = Number(new URLSearchParams(query).get('page') ?? 1);
      const items = lists[base.split('/').at(-1)] ?? [];
      return {
        items: items.slice(page - 1, page),
        meta: { total: items.length, page, pageSize: 1 },
      };
    },
  };
}

test('every page of a list is read, and only of the sections chosen', async () => {
  const client = fakeClient({ immunizations: [{ id: '1' }, { id: '2' }] });
  const data = await readRecord(client, 'p', new Set(['immunizations']));
  assert.deepEqual(data.immunizations, [{ id: '1' }, { id: '2' }]);
  assert.equal(data.encounters, undefined);
  // The two pages of immunizations, and the pending vaccines.
  assert.equal(client.asked.length, 3);
  assert.ok(
    client.asked.every((path) =>
      /\/(immunizations|vaccine-assignments)/.test(path),
    ),
  );
});

test('a section that cannot be read leaves no record to print', async () => {
  const client = fakeClient({}, { fail: 'encounters' });
  await assert.rejects(readRecord(client, 'p', every), /down/);
});

test('immunizations are printed by name, with the ones still to be given', async () => {
  const client = fakeClient({
    immunizations: [
      { id: '1', vaccineName: 'Tres Vírica', dateAdministered: '2026-01-02' },
    ],
  });
  const data = await readRecord(client, 'p', new Set(['immunizations']));
  assert.ok(
    client.asked.some((path) => path.endsWith('/vaccine-assignments')),
    'the pending ones are read too',
  );
  const printed = text(
    recordDocument(
      patient,
      new Set(['immunizations']),
      {
        ...data,
        assignedVaccines: [
          { id: 'a', vaccineName: 'Influenza', plannedOn: null },
        ],
      },
      now,
    ),
    'Inmunizaciones',
  );
  assert.match(printed, /Tres Vírica · 02-01-2026/);
  assert.match(printed, /Pendiente: Influenza · Sin fecha prevista/);
});
