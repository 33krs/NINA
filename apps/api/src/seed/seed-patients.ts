/*
 * The twenty practice patients, written one by one so that each story holds:
 * background, problems, symptoms, vital signs, diagnosis, prescription,
 * vaccines and controls right for the age. Everyone here is fictitious, and the
 * clinical content is teaching material that has NOT been validated by a
 * clinician: a nursing teacher should review it before relying on it.
 *
 * Nothing is dated with a calendar day. Ages, encounters and appointments are
 * counted from the day of loading, so the newborn is still one.
 */
import type {
  FamilyRelationship,
  PosologyUnit,
  PrescriptionType,
} from '@prisma/client';
import type { VitalSignValues } from '../modules/vital-signs/vital-signs-rules';
import type {
  FonasaTierValue,
  HealthInsuranceValue,
} from '../patients/patient-insurance';

/** A length of life: an age now, or the age at which something happened. */
export interface Age {
  readonly years?: number;
  readonly months?: number;
  readonly days?: number;
}

export type ProfessionalKey =
  | 'physician-1'
  | 'physician-2'
  | 'nurse-1'
  | 'midwife-1'
  | 'nutritionist-1'
  | 'psychologist-1';

export interface CaseItem {
  readonly medication: string;
  /** For tablets and capsules: the units come out of it. */
  readonly posology?: {
    readonly dose: number;
    readonly every: number;
    readonly everyUnit: PosologyUnit;
    readonly duration: number;
    readonly durationUnit: PosologyUnit;
  };
  /** For bottles and inhalers: how many, with the instructions in words. */
  readonly quantity?: number;
  readonly instructions?: string;
}

export interface CasePrescription {
  /** For morbidity when left out. */
  readonly type?: PrescriptionType;
  /** PENDING waits for the students; PARTIAL delivers the first item only. */
  readonly delivery: 'DELIVERED' | 'PARTIAL' | 'PENDING';
  readonly items: readonly CaseItem[];
}

export interface CaseEncounter {
  readonly daysAgo: number;
  readonly by: ProfessionalKey;
  readonly symptoms: string;
  readonly subjective: string;
  readonly objective: string;
  readonly assessment: string;
  readonly plan: string;
  /** The first one is the principal. */
  readonly diagnoses: readonly ({ code: string } | { text: string })[];
  readonly vitals: VitalSignValues;
  readonly prescription?: CasePrescription;
}

/** A dose given at an age, some days ago, or in this year's campaign. */
export type CaseDose =
  | { readonly code: string; readonly at: Age }
  | { readonly code: string; readonly daysAgo: number }
  | { readonly code: string; readonly campaign: true };

export interface CasePatient {
  readonly key: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly sex: 'FEMALE' | 'MALE';
  readonly age: Age;
  /** The body of the practice RUT; a newborn without one names its mother. */
  readonly rut?: number;
  readonly mother?: string;
  readonly insurance: readonly [HealthInsuranceValue, FonasaTierValue | null];
  readonly birth?: {
    readonly weeks: number;
    readonly days: number;
    readonly grams: number;
  };
  readonly family?: string;
  readonly background: {
    readonly surgeries?: string;
    readonly allergies?: string;
    readonly regularMedications?: string;
    readonly habits?: string;
    readonly other?: string;
    readonly familyHistory?: readonly (readonly [FamilyRelationship, string])[];
  };
  /** Active health problems, with the age at which each started. */
  readonly problems?: readonly {
    readonly code: string;
    readonly since: Age;
  }[];
  readonly encounters: readonly CaseEncounter[];
  readonly upcoming?: readonly {
    readonly inDays: number;
    readonly by: ProfessionalKey;
    readonly status?: 'PENDING' | 'CONFIRMED' | 'CANCELLED';
  }[];
  /** Health supervision controls up to today, with what was noted. */
  readonly supervision?: string;
  readonly controls?: readonly {
    readonly daysAgo: number;
    readonly performedBy: 'PHYSICIAN' | 'NURSE' | 'MIDWIFE' | 'OTHER';
    readonly observations: string;
  }[];
  /**
   * The doses of the child calendar due by today and not given, as `CODE:dose`.
   * Every other due dose is given.
   */
  readonly missedDoses?: readonly string[];
  /** Doses given outside the child calendar. */
  readonly vaccines?: readonly CaseDose[];
  readonly pendingVaccines?: readonly {
    readonly code: string;
    readonly inDays: number;
  }[];
}

export interface CaseFamily {
  readonly key: string;
  readonly address: string;
  readonly socialRiskLevel: number;
}

export const FAMILIES: readonly CaseFamily[] = [
  {
    key: 'munoz',
    address: 'Pasaje Ficticio 214, Villa Práctica',
    socialRiskLevel: 2,
  },
  {
    key: 'gonzalez',
    address: 'Calle Ejemplo 1180, Sector Simulado',
    socialRiskLevel: 1,
  },
  {
    key: 'herrera',
    address: 'Avenida Simulación 45, Barrio Demostración',
    socialRiskLevel: 3,
  },
  {
    key: 'castillo',
    address: 'Calle de Prueba 872, Población Modelo',
    socialRiskLevel: 3,
  },
  {
    key: 'vergara',
    address: 'Pasaje Ensayo 39, Villa Ensayo',
    socialRiskLevel: 4,
  },
  {
    key: 'vidal',
    address: 'Calle Modelo 507, Población Ejemplo',
    socialRiskLevel: 2,
  },
];

const tablets = (
  medication: string,
  dose: number,
  hours: number,
  days: number,
): CaseItem => ({
  medication,
  posology: {
    dose,
    every: hours,
    everyUnit: 'HOUR',
    duration: days,
    durationUnit: 'DAY',
  },
});

const container = (
  medication: string,
  instructions: string,
  quantity = 1,
): CaseItem => ({ medication, quantity, instructions });

export const PATIENTS: readonly CasePatient[] = [
  {
    key: 'mateo',
    firstName: 'Mateo',
    lastName: 'Muñoz Rojas',
    sex: 'MALE',
    age: { days: 12 },
    mother: 'javiera',
    insurance: ['FONASA', 'B'],
    birth: { weeks: 39, days: 2, grams: 3450 },
    family: 'munoz',
    background: {
      other:
        'Parto vaginal a término sin complicaciones. Lactancia materna exclusiva.',
      familyHistory: [
        ['MOTHER', 'Anemia en el postparto'],
        ['GRANDPARENT', 'Hipertensión arterial'],
      ],
    },
    encounters: [
      {
        daysAgo: 6,
        by: 'midwife-1',
        symptoms:
          'Color amarillento de la piel desde el tercer día de vida. Se alimenta bien.',
        subjective:
          'La madre refiere que toma pecho cada 2 a 3 horas y moja seis pañales al día.',
        objective:
          'Activo y reactivo. Ictericia leve en cara y tronco. Cordón en vías de caída, sin signos de infección. Buen acople al pecho.',
        assessment:
          'Recién nacido sano con ictericia fisiológica y baja de peso esperada.',
        plan: 'Lactancia materna a libre demanda y vitamina D. Consultar si la ictericia aumenta, rechaza el pecho o está decaído. Control del primer mes.',
        diagnoses: [
          { code: 'Z00.1' },
          { text: 'Ictericia fisiológica del recién nacido' },
        ],
        vitals: {
          weightKg: 3.38,
          heightCm: 50.5,
          headCircumferenceCm: 35,
          heartRateBpm: 142,
          respiratoryRatePerMin: 44,
          temperatureC: 36.8,
          temperatureSite: 'AXILLARY',
          oxygenSaturationPct: 98,
        },
        prescription: {
          delivery: 'DELIVERED',
          items: [
            container('VITAMINA-D3', '400 UI una vez al día, por vía oral.'),
          ],
        },
      },
    ],
    upcoming: [{ inDays: 16, by: 'nurse-1' }],
    supervision:
      'Lactancia materna exclusiva. Reflejos presentes y apego adecuado.',
  },
  {
    key: 'javiera',
    firstName: 'Javiera',
    lastName: 'Rojas Soto',
    sex: 'FEMALE',
    age: { years: 27, months: 4 },
    rut: 30_418_205,
    insurance: ['FONASA', 'B'],
    family: 'munoz',
    background: {
      habits: 'No fuma ni consume alcohol.',
      other: 'Primer parto, vaginal, hace 12 días.',
      familyHistory: [['MOTHER', 'Hipertensión arterial']],
    },
    problems: [{ code: 'D50.9', since: { years: 27, months: 3 } }],
    encounters: [
      {
        daysAgo: 6,
        by: 'midwife-1',
        symptoms: 'Cansancio, mareo al levantarse y molestia perineal.',
        subjective:
          'Refiere que amamanta sin dolor y que duerme poco. Se siente acompañada.',
        objective:
          'Útero contraído bajo el ombligo, loquios escasos sin mal olor, mamas sin signos de mastitis. Hemoglobina 10,6 g/dL.',
        assessment: 'Puerperio con anemia leve por falta de hierro.',
        plan: 'Sulfato ferroso por dos meses y paracetamol si hay dolor. Orientar en lactancia, regulación de la fertilidad y signos de alarma del puerperio.',
        diagnoses: [{ code: 'Z39.2' }, { code: 'D50.9' }],
        vitals: {
          weightKg: 66.5,
          heightCm: 163,
          systolicMmHg: 108,
          diastolicMmHg: 68,
          heartRateBpm: 86,
          temperatureC: 36.7,
          temperatureSite: 'AXILLARY',
          painScale: 3,
        },
        prescription: {
          type: 'MATERNAL',
          delivery: 'DELIVERED',
          items: [
            tablets('HIERRO-200', 1, 24, 60),
            tablets('PARACETAMOL-500', 2, 8, 3),
          ],
        },
      },
    ],
    controls: [
      {
        daysAgo: 6,
        performedBy: 'MIDWIFE',
        observations:
          'Control de puerperio. Lactancia bien establecida y ánimo adecuado.',
      },
    ],
    vaccines: [
      { code: 'DTPA', daysAgo: 82 },
      { code: 'INFLUENZA', campaign: true },
    ],
  },
  {
    key: 'diego',
    firstName: 'Diego',
    lastName: 'Muñoz Pérez',
    sex: 'MALE',
    age: { years: 29, months: 7 },
    rut: 30_127_884,
    insurance: ['ISAPRE', null],
    family: 'munoz',
    background: {
      habits: 'Fumador ocasional. Trabaja en bodega levantando carga.',
      other: 'Fractura de muñeca derecha a los 15 años, tratada con yeso.',
      familyHistory: [['FATHER', 'Diabetes mellitus tipo 2']],
    },
    encounters: [
      {
        daysAgo: 9,
        by: 'physician-1',
        symptoms:
          'Dolor lumbar desde hace tres días, tras levantar una caja. Empeora al agacharse.',
        subjective:
          'Niega dolor que baje a las piernas, adormecimiento o fiebre.',
        objective:
          'Contractura paravertebral lumbar. Lasègue negativo. Fuerza y sensibilidad conservadas.',
        assessment: 'Lumbago agudo mecánico.',
        plan: 'Calor local, mantenerse activo, paracetamol e ibuprofeno por cinco días y educación en manejo de cargas. Consultar si el dolor baja a la pierna o pierde fuerza.',
        diagnoses: [{ code: 'M54.5' }],
        vitals: {
          weightKg: 82,
          heightCm: 176,
          systolicMmHg: 122,
          diastolicMmHg: 78,
          heartRateBpm: 74,
          temperatureC: 36.5,
          temperatureSite: 'AXILLARY',
          painScale: 6,
        },
        prescription: {
          delivery: 'DELIVERED',
          items: [
            tablets('PARACETAMOL-500', 2, 8, 5),
            tablets('IBUPROFENO-400', 1, 8, 5),
          ],
        },
      },
    ],
    vaccines: [{ code: 'COVID19', daysAgo: 1500 }],
  },
  {
    key: 'emilia',
    firstName: 'Emilia',
    lastName: 'González Araya',
    sex: 'FEMALE',
    age: { months: 4, days: 8 },
    rut: 39_512_340,
    insurance: ['FONASA', 'C'],
    birth: { weeks: 35, days: 4, grams: 2300 },
    family: 'gonzalez',
    background: {
      other: 'Prematura de 35 semanas. Dos días en observación al nacer.',
      familyHistory: [
        ['MOTHER', 'Hipotiroidismo'],
        ['SIBLING', 'Otitis media'],
      ],
    },
    encounters: [
      {
        daysAgo: 4,
        by: 'nurse-1',
        symptoms:
          'Romadizo y fiebre desde ayer. Toma menos pecho que habitualmente.',
        subjective: 'La madre viene al control de los 4 meses y a vacunar.',
        objective:
          'Activa e hidratada. Congestión nasal, pulmones sin ruidos agregados y oídos normales. Desarrollo acorde a la edad corregida.',
        assessment:
          'Resfrío común con fiebre. Se difieren las vacunas de los 4 meses.',
        plan: 'Aseo nasal con suero fisiológico y paracetamol si tiene fiebre. Mantener hierro y vitamina D. Vacunar cuando esté sin fiebre. Consultar si respira con dificultad o rechaza la alimentación.',
        diagnoses: [{ code: 'J06.9' }, { code: 'Z00.1' }],
        vitals: {
          weightKg: 5.9,
          heightCm: 60.5,
          headCircumferenceCm: 40.5,
          heartRateBpm: 152,
          respiratoryRatePerMin: 42,
          temperatureC: 38.1,
          temperatureSite: 'AXILLARY',
          oxygenSaturationPct: 98,
        },
        prescription: {
          delivery: 'DELIVERED',
          items: [
            container(
              'PARACETAMOL-GOTAS',
              '0,9 mL (90 mg) cada 6 horas solo si hay fiebre, por un máximo de 3 días.',
            ),
            container('HIERRO-GOTAS', '0,5 mL una vez al día.'),
            container('VITAMINA-D3', '400 UI una vez al día.'),
          ],
        },
      },
    ],
    upcoming: [{ inDays: 5, by: 'nurse-1' }],
    supervision: 'Crecimiento adecuado para la edad corregida.',
    missedDoses: ['HEXAVALENT:2', 'PCV:2', 'MENB:2'],
    pendingVaccines: [
      { code: 'HEXAVALENT', inDays: 5 },
      { code: 'PCV', inDays: 5 },
      { code: 'MENB', inDays: 5 },
    ],
  },
  {
    key: 'benjamin',
    firstName: 'Benjamín',
    lastName: 'González Araya',
    sex: 'MALE',
    age: { years: 3, months: 2 },
    rut: 38_204_771,
    insurance: ['FONASA', 'C'],
    birth: { weeks: 39, days: 5, grams: 3320 },
    family: 'gonzalez',
    background: {
      other: 'Nacido a término. Asiste a jardín infantil.',
      familyHistory: [['MOTHER', 'Hipotiroidismo']],
    },
    encounters: [
      {
        daysAgo: 5,
        by: 'physician-2',
        symptoms:
          'Dolor de oído derecho y fiebre de 38,6 °C desde anoche. Llora al acostarse.',
        subjective: 'Tuvo romadizo la semana anterior. Come menos.',
        objective:
          'Tímpano derecho rojo y abombado. Faringe algo congestiva. Sin rigidez de nuca.',
        assessment: 'Otitis media aguda derecha.',
        plan: 'Amoxicilina por 7 días y paracetamol para el dolor o la fiebre. Control si la fiebre sigue pasadas 72 horas.',
        diagnoses: [{ code: 'H66.9' }],
        vitals: {
          weightKg: 14.6,
          heightCm: 95,
          heartRateBpm: 124,
          respiratoryRatePerMin: 28,
          temperatureC: 38.4,
          temperatureSite: 'AXILLARY',
          oxygenSaturationPct: 98,
          painScale: 6,
        },
        prescription: {
          delivery: 'DELIVERED',
          items: [
            container(
              'AMOXICILINA-SUSPENSION',
              '4 mL (400 mg) cada 8 horas por 7 días.',
            ),
            container(
              'PARACETAMOL-JARABE',
              '9 mL (216 mg) cada 6 horas si hay dolor o fiebre.',
            ),
          ],
        },
      },
    ],
    upcoming: [{ inDays: 2, by: 'physician-2' }],
    supervision: 'Desarrollo psicomotor normal para la edad.',
    vaccines: [{ code: 'INFLUENZA', campaign: true }],
  },
  {
    key: 'fernanda',
    firstName: 'Fernanda',
    lastName: 'Araya Díaz',
    sex: 'FEMALE',
    age: { years: 34, months: 1 },
    rut: 30_733_019,
    insurance: ['FONASA', 'C'],
    family: 'gonzalez',
    background: {
      surgeries: 'Cesárea hace 4 meses.',
      regularMedications: 'Levotiroxina 100 mcg al día.',
      habits: 'No fuma.',
      familyHistory: [['MOTHER', 'Hipotiroidismo']],
    },
    problems: [{ code: 'E03.9', since: { years: 29 } }],
    encounters: [
      {
        daysAgo: 18,
        by: 'physician-1',
        symptoms: 'Cansancio y sensación de frío en las últimas semanas.',
        subjective:
          'Duerme poco por la lactante. A veces olvida el medicamento.',
        objective:
          'Piel algo seca. Tiroides no palpable. TSH reciente 6,2 mUI/L.',
        assessment: 'Hipotiroidismo con TSH sobre la meta en el postparto.',
        plan: 'Levotiroxina en ayunas, todos los días. Control de TSH en 6 a 8 semanas.',
        diagnoses: [{ code: 'E03.9' }],
        vitals: {
          weightKg: 71,
          heightCm: 164,
          systolicMmHg: 116,
          diastolicMmHg: 74,
          heartRateBpm: 64,
          temperatureC: 36.4,
          temperatureSite: 'AXILLARY',
        },
        prescription: {
          type: 'CHRONIC',
          delivery: 'DELIVERED',
          items: [tablets('LEVOTIROXINA-100', 1, 24, 90)],
        },
      },
    ],
    vaccines: [{ code: 'INFLUENZA', campaign: true }],
  },
  {
    key: 'sofia',
    firstName: 'Sofía',
    lastName: 'Herrera Vidal',
    sex: 'FEMALE',
    age: { months: 8, days: 10 },
    rut: 39_103_662,
    insurance: ['FONASA', 'B'],
    birth: { weeks: 38, days: 6, grams: 3180 },
    family: 'herrera',
    background: {
      other: 'Asiste a sala cuna.',
      familyHistory: [
        ['FATHER', 'Asma bronquial'],
        ['SIBLING', 'Asma bronquial'],
      ],
    },
    encounters: [
      {
        daysAgo: 70,
        by: 'nurse-1',
        symptoms: 'Sin molestias. Control de los 6 meses.',
        subjective: 'La madre consulta cómo partir con la comida.',
        objective:
          'Se sienta con apoyo, toma objetos y ríe. Examen físico normal.',
        assessment: 'Lactante sana, crecimiento y desarrollo adecuados.',
        plan: 'Iniciar alimentación complementaria y mantener la lactancia. Prevención de caídas y accidentes.',
        diagnoses: [{ code: 'Z00.1' }],
        vitals: {
          weightKg: 7.6,
          heightCm: 66,
          headCircumferenceCm: 42.5,
          heartRateBpm: 130,
          respiratoryRatePerMin: 36,
          temperatureC: 36.6,
          temperatureSite: 'AXILLARY',
        },
      },
      {
        daysAgo: 3,
        by: 'physician-2',
        symptoms:
          'Tos y respiración agitada desde hace dos días, después de un romadizo. Toma menos leche.',
        subjective: 'En la sala cuna hay otros niños resfriados.',
        objective:
          'Activa, sin cianosis. Retracción subcostal leve y sibilancias en ambos pulmones.',
        assessment: 'Bronquiolitis aguda leve.',
        plan: 'Aseo nasal frecuente, fraccionar la alimentación y posición semisentada. Control en 48 horas. Volver de inmediato si le cuesta más respirar, deja de comer o está decaída.',
        diagnoses: [{ code: 'J21.9' }],
        vitals: {
          weightKg: 8.4,
          heightCm: 69,
          headCircumferenceCm: 44,
          heartRateBpm: 148,
          respiratoryRatePerMin: 48,
          temperatureC: 37.6,
          temperatureSite: 'AXILLARY',
          oxygenSaturationPct: 95,
        },
        prescription: {
          delivery: 'PENDING',
          items: [
            container(
              'PARACETAMOL-GOTAS',
              '1,2 mL (120 mg) cada 6 horas solo si hay fiebre.',
            ),
          ],
        },
      },
    ],
    upcoming: [{ inDays: 1, by: 'physician-2' }],
    supervision: 'Crecimiento y desarrollo adecuados para la edad.',
  },
  {
    key: 'isidora',
    firstName: 'Isidora',
    lastName: 'Herrera Vidal',
    sex: 'FEMALE',
    age: { years: 5, months: 3 },
    rut: 37_645_208,
    insurance: ['FONASA', 'B'],
    birth: { weeks: 39, days: 0, grams: 3290 },
    family: 'herrera',
    background: {
      other: 'Crisis de sibilancias desde los 3 años.',
      familyHistory: [['FATHER', 'Asma bronquial']],
    },
    problems: [{ code: 'J45.9', since: { years: 4 } }],
    encounters: [
      {
        daysAgo: 12,
        by: 'physician-2',
        symptoms: 'Tos de noche y silbido al respirar desde hace tres días.',
        subjective:
          'Los síntomas empeoran al correr. No tiene fiebre. El padre fuma fuera de la casa.',
        objective:
          'Sibilancias espiratorias escasas, sin uso de musculatura accesoria.',
        assessment: 'Crisis de asma leve.',
        plan: 'Salbutamol con aerocámara por 5 días. Enseñar la técnica inhalatoria y evitar el humo de tabaco.',
        diagnoses: [{ code: 'J45.9' }],
        vitals: {
          weightKg: 19,
          heightCm: 110,
          heartRateBpm: 108,
          respiratoryRatePerMin: 28,
          temperatureC: 36.8,
          temperatureSite: 'AXILLARY',
          oxygenSaturationPct: 96,
        },
        prescription: {
          delivery: 'DELIVERED',
          items: [
            container(
              'SALBUTAMOL-100',
              '2 puff con aerocámara cada 6 horas por 5 días y después si hay síntomas.',
            ),
          ],
        },
      },
    ],
    supervision: 'Desarrollo normal. Come variado y duerme bien.',
    vaccines: [{ code: 'INFLUENZA', campaign: true }],
  },
  {
    key: 'tomas',
    firstName: 'Tomás',
    lastName: 'Castillo Reyes',
    sex: 'MALE',
    age: { years: 7, months: 6 },
    rut: 36_219_457,
    insurance: ['FONASA', 'D'],
    family: 'castillo',
    background: {
      allergies: 'Polen de gramíneas.',
      familyHistory: [
        ['MOTHER', 'Migraña'],
        ['FATHER', 'Hipertensión arterial'],
        ['GRANDPARENT', 'Diabetes mellitus tipo 2'],
      ],
    },
    problems: [{ code: 'J30.4', since: { years: 5 } }],
    encounters: [
      {
        daysAgo: 10,
        by: 'physician-2',
        symptoms:
          'Estornudos, picazón de nariz y ojos y nariz tapada desde que empezó la primavera.',
        subjective: 'Duerme con la boca abierta. Sin fiebre ni ahogo.',
        objective:
          'Mucosa nasal pálida e hinchada, conjuntivas algo rojas y pulmones normales.',
        assessment: 'Rinitis alérgica estacional.',
        plan: 'Loratadina diaria por un mes, lavado nasal y evitar los alérgenos.',
        diagnoses: [{ code: 'J30.4' }],
        vitals: {
          weightKg: 25,
          heightCm: 124,
          systolicMmHg: 96,
          diastolicMmHg: 60,
          heartRateBpm: 92,
          respiratoryRatePerMin: 20,
          temperatureC: 36.5,
          temperatureSite: 'AXILLARY',
          oxygenSaturationPct: 98,
        },
        prescription: {
          delivery: 'DELIVERED',
          items: [
            container(
              'LORATADINA-JARABE',
              '5 mL (5 mg) una vez al día por 30 días.',
              2,
            ),
          ],
        },
      },
    ],
    supervision: 'Buen rendimiento escolar. Visión y audición normales.',
    vaccines: [
      { code: 'DTPA', at: { years: 6, months: 6 } },
      { code: 'INFLUENZA', campaign: true },
    ],
  },
  {
    key: 'florencia',
    firstName: 'Florencia',
    lastName: 'Castillo Reyes',
    sex: 'FEMALE',
    age: { years: 10, months: 2 },
    rut: 35_480_916,
    insurance: ['FONASA', 'D'],
    family: 'castillo',
    background: {
      habits:
        'Toma bebidas azucaradas a diario y usa pantallas más de 3 horas al día.',
      familyHistory: [
        ['GRANDPARENT', 'Diabetes mellitus tipo 2'],
        ['FATHER', 'Obesidad'],
      ],
    },
    problems: [
      { code: 'E66.9', since: { years: 9 } },
      { code: 'K02.9', since: { years: 10 } },
    ],
    encounters: [
      {
        daysAgo: 14,
        by: 'nutritionist-1',
        symptoms: 'Se cansa en educación física y le duele una muela.',
        subjective:
          'La madre refiere colaciones envasadas y poca actividad fuera del colegio.',
        objective:
          'Peso sobre lo esperado para la talla. Oscurecimiento leve de la piel del cuello. Caries en un molar inferior.',
        assessment: 'Obesidad infantil con riesgo metabólico y caries.',
        plan: 'Cambios de alimentación en familia, 60 minutos diarios de actividad física, glicemia y perfil lipídico, y derivación a dentista.',
        diagnoses: [{ code: 'E66.9' }, { code: 'K02.9' }],
        vitals: {
          weightKg: 48,
          heightCm: 141,
          systolicMmHg: 108,
          diastolicMmHg: 68,
          heartRateBpm: 84,
          waistCm: 79,
          capillaryGlucoseMgDl: 92,
        },
      },
    ],
    upcoming: [{ inDays: 9, by: 'nutritionist-1' }],
    vaccines: [
      { code: 'DTPA', at: { years: 6, months: 7 } },
      { code: 'HPV', at: { years: 9, months: 8 } },
      { code: 'INFLUENZA', campaign: true },
    ],
  },
  {
    key: 'marcelo',
    firstName: 'Marcelo',
    lastName: 'Castillo Pinto',
    sex: 'MALE',
    age: { years: 45, months: 5 },
    rut: 30_951_473,
    insurance: ['FONASA', 'D'],
    family: 'castillo',
    background: {
      regularMedications: 'Losartán 50 mg cada 12 horas.',
      habits:
        'Fuma 5 cigarrillos al día, sedentario, alcohol los fines de semana.',
      familyHistory: [
        ['MOTHER', 'Diabetes mellitus tipo 2 e hipertensión arterial'],
        ['FATHER', 'Infarto al miocardio a los 58 años'],
      ],
    },
    problems: [
      { code: 'E66.9', since: { years: 38 } },
      { code: 'I10', since: { years: 40 } },
    ],
    encounters: [
      {
        daysAgo: 40,
        by: 'physician-1',
        symptoms: 'Dolor de cabeza en las mañanas.',
        subjective: 'Dejó de tomar el medicamento hace dos semanas.',
        objective: 'Presión alta en dos tomas. Sin signos neurológicos.',
        assessment: 'Hipertensión sin control por falta de adherencia.',
        plan: 'Reiniciar losartán, anotar la presión en casa, bajar la sal y el tabaco. Control en un mes.',
        diagnoses: [{ code: 'I10' }],
        vitals: {
          weightKg: 92,
          heightCm: 174,
          systolicMmHg: 154,
          diastolicMmHg: 98,
          heartRateBpm: 82,
        },
        prescription: {
          type: 'CHRONIC',
          delivery: 'DELIVERED',
          items: [tablets('LOSARTAN-50', 1, 12, 90)],
        },
      },
      {
        daysAgo: 7,
        by: 'physician-1',
        symptoms: 'Sin dolor de cabeza.',
        subjective:
          'Toma el medicamento todos los días. Sigue fumando, menos que antes.',
        objective: 'Presión más baja. Examen cardiopulmonar normal.',
        assessment: 'Hipertensión en vías de control. Obesidad.',
        plan: 'Mantener el tratamiento, caminar 30 minutos al día y control en tres meses con exámenes.',
        diagnoses: [{ code: 'I10' }, { code: 'E66.9' }],
        vitals: {
          weightKg: 91,
          heightCm: 174,
          systolicMmHg: 136,
          diastolicMmHg: 86,
          heartRateBpm: 76,
          waistCm: 103,
        },
      },
    ],
    controls: [
      {
        daysAgo: 7,
        performedBy: 'NURSE',
        observations:
          'Control cardiovascular. Mejor adherencia; persiste el tabaquismo y se ofrece consejería.',
      },
    ],
    vaccines: [{ code: 'COVID19', daysAgo: 1500 }],
  },
  {
    key: 'patricia',
    firstName: 'Patricia',
    lastName: 'Reyes Núñez',
    sex: 'FEMALE',
    age: { years: 42, months: 8 },
    rut: 31_264_590,
    insurance: ['FONASA', 'D'],
    family: 'castillo',
    background: {
      surgeries: 'Apendicectomía a los 20 años.',
      habits: 'No fuma. Duerme de 5 a 6 horas.',
      familyHistory: [['MOTHER', 'Migraña']],
    },
    problems: [{ code: 'G43.9', since: { years: 25 } }],
    encounters: [
      {
        daysAgo: 8,
        by: 'physician-1',
        symptoms:
          'Dolor pulsátil en un lado de la cabeza desde ayer, con náuseas y molestia con la luz.',
        subjective:
          'Las crisis aparecen una o dos veces al mes, sobre todo si duerme poco.',
        objective: 'Examen neurológico normal, sin rigidez de nuca.',
        assessment: 'Crisis de migraña sin signos de alarma.',
        plan: 'Analgésicos al comienzo de la crisis, descanso en lugar oscuro y diario de cefaleas. Consultar si el dolor es súbito, muy intenso o distinto del habitual.',
        diagnoses: [{ code: 'G43.9' }],
        vitals: {
          weightKg: 64,
          heightCm: 161,
          systolicMmHg: 118,
          diastolicMmHg: 76,
          heartRateBpm: 72,
          temperatureC: 36.4,
          temperatureSite: 'AXILLARY',
          painScale: 7,
        },
        prescription: {
          delivery: 'DELIVERED',
          items: [
            tablets('PARACETAMOL-500', 2, 8, 3),
            tablets('IBUPROFENO-400', 1, 8, 3),
          ],
        },
      },
    ],
    vaccines: [{ code: 'COVID19', daysAgo: 1500 }],
  },
  {
    key: 'rosa',
    firstName: 'Rosa',
    lastName: 'Pinto Salazar',
    sex: 'FEMALE',
    age: { years: 72, months: 3 },
    rut: 30_052_768,
    insurance: ['FONASA', 'B'],
    family: 'castillo',
    background: {
      surgeries: 'Colecistectomía a los 50 años.',
      allergies: 'Penicilina (urticaria).',
      regularMedications:
        'Metformina 850 mg, losartán 50 mg y atorvastatina 20 mg.',
      habits: 'No fuma. Camina tres veces por semana.',
      familyHistory: [
        ['MOTHER', 'Diabetes mellitus tipo 2'],
        ['SIBLING', 'Accidente cerebrovascular'],
      ],
    },
    problems: [
      { code: 'I10', since: { years: 55 } },
      { code: 'E11.9', since: { years: 60 } },
      { code: 'M17.9', since: { years: 65 } },
    ],
    encounters: [
      {
        daysAgo: 11,
        by: 'physician-1',
        symptoms:
          'Dolor en las dos rodillas al subir escaleras y más sed que de costumbre.',
        subjective: 'Reconoce haber comido más pan y dulces este mes.',
        objective:
          'Pies sin lesiones y con sensibilidad conservada. Crujidos en las rodillas, sin derrame. Hemoglobina glicosilada 7,8 %.',
        assessment:
          'Diabetes tipo 2 e hipertensión sobre la meta. Artrosis de ambas rodillas.',
        plan: 'Ajustar la alimentación, mantener los medicamentos, paracetamol para el dolor, fondo de ojo y examen de orina anual. Control en tres meses.',
        diagnoses: [{ code: 'E11.9' }, { code: 'I10' }, { code: 'M17.9' }],
        vitals: {
          weightKg: 74,
          heightCm: 154,
          systolicMmHg: 146,
          diastolicMmHg: 86,
          heartRateBpm: 80,
          capillaryGlucoseMgDl: 168,
          waistCm: 99,
          painScale: 5,
        },
        prescription: {
          type: 'CHRONIC',
          delivery: 'DELIVERED',
          items: [
            tablets('METFORMINA-850', 1, 12, 90),
            tablets('LOSARTAN-50', 1, 12, 90),
            tablets('ATORVASTATINA-20', 1, 24, 90),
            tablets('PARACETAMOL-500', 2, 8, 30),
          ],
        },
      },
    ],
    upcoming: [{ inDays: 12, by: 'nutritionist-1' }],
    controls: [
      {
        daysAgo: 11,
        performedBy: 'NURSE',
        observations:
          'Control cardiovascular: cuidado de los pies y reconocimiento de la hipoglicemia.',
      },
    ],
    vaccines: [
      { code: 'PPSV23', at: { years: 65, months: 2 } },
      { code: 'INFLUENZA', campaign: true },
      { code: 'COVID19', campaign: true },
    ],
  },
  {
    key: 'martin',
    firstName: 'Martín',
    lastName: 'Vergara Soto',
    sex: 'MALE',
    age: { years: 14, months: 5 },
    rut: 34_817_302,
    insurance: ['FONASA', 'B'],
    family: 'vergara',
    background: {
      habits: 'Juega fútbol tres veces por semana.',
      familyHistory: [
        ['GRANDPARENT', 'Enfermedad pulmonar obstructiva crónica'],
      ],
    },
    encounters: [
      {
        daysAgo: 2,
        by: 'physician-1',
        symptoms:
          'Dolor e hinchazón del tobillo izquierdo tras una caída jugando fútbol.',
        subjective: 'Se dobló el pie hacia adentro. Pudo caminar cojeando.',
        objective:
          'Hinchazón y moretón bajo el maléolo externo. Apoya con dolor, sin dolor óseo en los maléolos.',
        assessment: 'Esguince leve del tobillo izquierdo.',
        plan: 'Reposo relativo, hielo, vendaje y pie en alto. Ibuprofeno por 5 días y sin deporte por dos semanas.',
        diagnoses: [{ code: 'S93.4' }],
        vitals: {
          weightKg: 58,
          heightCm: 168,
          systolicMmHg: 112,
          diastolicMmHg: 70,
          heartRateBpm: 78,
          temperatureC: 36.5,
          temperatureSite: 'AXILLARY',
          painScale: 6,
        },
        prescription: {
          delivery: 'PENDING',
          items: [tablets('IBUPROFENO-400', 1, 8, 5)],
        },
      },
    ],
    upcoming: [{ inDays: 12, by: 'physician-1' }],
    vaccines: [
      { code: 'HPV', at: { years: 9, months: 7 } },
      { code: 'DTPA', at: { years: 13, months: 8 } },
    ],
  },
  {
    key: 'antonia',
    firstName: 'Antonia',
    lastName: 'Vidal Morales',
    sex: 'FEMALE',
    age: { years: 17, months: 2 },
    rut: 33_590_184,
    insurance: ['FONASA', 'C'],
    family: 'vidal',
    background: {
      habits: 'No fuma ni consume alcohol. Cursa cuarto medio.',
      familyHistory: [
        ['MOTHER', 'Dismenorrea'],
        ['FATHER', 'Colesterol alto'],
      ],
    },
    problems: [
      { code: 'N94.6', since: { years: 14 } },
      { code: 'L70.0', since: { years: 15 } },
    ],
    encounters: [
      {
        daysAgo: 6,
        by: 'physician-1',
        symptoms:
          'Dolor pélvico fuerte los dos primeros días de la menstruación; faltó al colegio.',
        subjective: 'Ciclos regulares. También le preocupan las espinillas.',
        objective: 'Abdomen blando, sin masas. Comedones y pápulas en la cara.',
        assessment: 'Dismenorrea primaria y acné leve.',
        plan: 'Ibuprofeno desde el inicio de la regla por 3 días, calor local y actividad física. Aseo facial suave.',
        diagnoses: [{ code: 'N94.6' }, { code: 'L70.0' }],
        vitals: {
          weightKg: 57,
          heightCm: 162,
          systolicMmHg: 108,
          diastolicMmHg: 66,
          heartRateBpm: 76,
          temperatureC: 36.5,
          temperatureSite: 'AXILLARY',
          painScale: 7,
        },
        prescription: {
          delivery: 'DELIVERED',
          items: [tablets('IBUPROFENO-400', 1, 8, 3)],
        },
      },
    ],
    vaccines: [
      { code: 'HPV', at: { years: 9, months: 6 } },
      { code: 'DTPA', at: { years: 13, months: 6 } },
    ],
  },
  {
    key: 'gloria',
    firstName: 'Gloria',
    lastName: 'Morales Tapia',
    sex: 'FEMALE',
    age: { years: 50, months: 6 },
    rut: 31_705_826,
    insurance: ['FONASA', 'C'],
    family: 'vidal',
    background: {
      surgeries: 'Cesárea.',
      habits: 'Duerme mal y toma cuatro cafés al día.',
      familyHistory: [['MOTHER', 'Cáncer de mama']],
    },
    problems: [
      { code: 'N95.1', since: { years: 49 } },
      { code: 'F41.9', since: { years: 50 } },
    ],
    encounters: [
      {
        daysAgo: 15,
        by: 'psychologist-1',
        symptoms:
          'Preocupación constante, cuesta dormir y tiene bochornos desde hace seis meses.',
        subjective: 'Relata sobrecarga en el trabajo y en la casa.',
        objective: 'Inquieta, con relato coherente. Sin ideación suicida.',
        assessment: 'Ansiedad con insomnio en la etapa del climaterio.',
        plan: 'Higiene del sueño, menos café, sesiones de apoyo y control con matrona por los síntomas del climaterio.',
        diagnoses: [{ code: 'F41.9' }, { code: 'G47.0' }, { code: 'N95.1' }],
        vitals: {
          weightKg: 66,
          heightCm: 158,
          systolicMmHg: 124,
          diastolicMmHg: 80,
          heartRateBpm: 86,
        },
      },
    ],
    upcoming: [
      { inDays: 7, by: 'psychologist-1' },
      { inDays: 13, by: 'midwife-1', status: 'PENDING' },
    ],
    vaccines: [{ code: 'COVID19', daysAgo: 1400 }],
  },
  {
    key: 'luis',
    firstName: 'Luis',
    lastName: 'Vidal Cárdenas',
    sex: 'MALE',
    age: { years: 58, months: 4 },
    rut: 30_389_641,
    insurance: ['FONASA', 'C'],
    family: 'vidal',
    background: {
      regularMedications: 'Atorvastatina 20 mg en la noche.',
      habits: 'Exfumador desde hace 5 años. Trabajo sedentario.',
      familyHistory: [['FATHER', 'Infarto al miocardio']],
    },
    problems: [
      { code: 'E78.5', since: { years: 52 } },
      { code: 'K21.9', since: { years: 55 } },
    ],
    encounters: [
      {
        daysAgo: 13,
        by: 'physician-1',
        symptoms: 'Ardor detrás del esternón después de comer y al acostarse.',
        subjective: 'Cena tarde y abundante. Sin baja de peso ni vómitos.',
        objective:
          'Abdomen blando, dolor leve en la boca del estómago. Colesterol LDL 148 mg/dL.',
        assessment: 'Reflujo gastroesofágico y dislipidemia sobre la meta.',
        plan: 'Omeprazol en ayunas por 4 semanas, no acostarse después de comer, tomar la atorvastatina a diario y cuidar la alimentación.',
        diagnoses: [{ code: 'K21.9' }, { code: 'E78.5' }],
        vitals: {
          weightKg: 86,
          heightCm: 172,
          systolicMmHg: 132,
          diastolicMmHg: 84,
          heartRateBpm: 70,
          capillaryGlucoseMgDl: 98,
          waistCm: 101,
        },
        prescription: {
          type: 'CHRONIC',
          delivery: 'PARTIAL',
          items: [
            tablets('ATORVASTATINA-20', 1, 24, 90),
            tablets('OMEPRAZOL-20', 1, 24, 28),
          ],
        },
      },
    ],
    upcoming: [{ inDays: 3, by: 'physician-1', status: 'CANCELLED' }],
    controls: [
      {
        daysAgo: 13,
        performedBy: 'PHYSICIAN',
        observations: 'Control de salud del adulto. Perfil lipídico anual.',
      },
    ],
    vaccines: [{ code: 'COVID19', daysAgo: 1400 }],
  },
  {
    key: 'hector',
    firstName: 'Héctor',
    lastName: 'Vergara Lillo',
    sex: 'MALE',
    age: { years: 81, months: 1 },
    rut: 30_006_293,
    insurance: ['FONASA', 'A'],
    family: 'vergara',
    background: {
      surgeries: 'Hernia inguinal derecha a los 70 años.',
      regularMedications: 'Salbutamol en inhalador y tamsulosina 0,4 mg.',
      habits: 'Exfumador de 40 paquetes al año; dejó el tabaco hace 10 años.',
      familyHistory: [['FATHER', 'Enfermedad pulmonar obstructiva crónica']],
    },
    problems: [
      { code: 'N40', since: { years: 68 } },
      { code: 'J44.9', since: { years: 70 } },
    ],
    encounters: [
      {
        daysAgo: 16,
        by: 'physician-1',
        symptoms:
          'Más ahogo al caminar y tos con flema en las mañanas. Se levanta dos veces a orinar en la noche.',
        subjective: 'La flema es clara. No ha tenido fiebre.',
        objective:
          'Espiración prolongada y algunos ruidos gruesos. Sin cianosis ni edema.',
        assessment:
          'Enfermedad pulmonar obstructiva crónica estable y próstata agrandada con síntomas nocturnos.',
        plan: 'Revisar la técnica inhalatoria, actividad suave y tamsulosina en la noche. Consultar si aumenta el ahogo, cambia el color de la flema o hay fiebre.',
        diagnoses: [{ code: 'J44.9' }, { code: 'N40' }],
        vitals: {
          weightKg: 63,
          heightCm: 167,
          systolicMmHg: 134,
          diastolicMmHg: 78,
          heartRateBpm: 84,
          respiratoryRatePerMin: 22,
          temperatureC: 36.4,
          temperatureSite: 'AXILLARY',
          oxygenSaturationPct: 92,
        },
        prescription: {
          type: 'CHRONIC',
          delivery: 'DELIVERED',
          items: [
            container(
              'SALBUTAMOL-100',
              '2 puff con aerocámara cada 6 horas si hay ahogo.',
            ),
            tablets('TAMSULOSINA-0.4', 1, 24, 90),
          ],
        },
      },
    ],
    upcoming: [{ inDays: 4, by: 'nurse-1' }],
    controls: [
      {
        daysAgo: 16,
        performedBy: 'NURSE',
        observations:
          'Control respiratorio. Vive con su nieto y se maneja solo en la casa.',
      },
    ],
    vaccines: [
      { code: 'INFLUENZA', campaign: true },
      { code: 'COVID19', campaign: true },
    ],
    pendingVaccines: [{ code: 'PPSV23', inDays: 4 }],
  },
  {
    key: 'constanza',
    firstName: 'Constanza',
    lastName: 'Paredes Lagos',
    sex: 'FEMALE',
    age: { years: 22, months: 9 },
    rut: 32_946_517,
    insurance: ['FONASA', 'A'],
    background: {
      habits: 'Universitaria. Duerme 4 a 5 horas en época de pruebas.',
      familyHistory: [['MOTHER', 'Depresión']],
    },
    problems: [
      { code: 'F41.9', since: { years: 20 } },
      { code: 'F32.9', since: { years: 22 } },
    ],
    encounters: [
      {
        daysAgo: 20,
        by: 'psychologist-1',
        symptoms:
          'Desgano, llanto frecuente y dificultad para concentrarse desde hace dos meses.',
        subjective: 'Ha dejado de ver a sus amistades. Niega ideas de muerte.',
        objective: 'Ánimo bajo, relato coherente, sin ideación suicida actual.',
        assessment: 'Episodio depresivo con síntomas ansiosos.',
        plan: 'Psicoterapia semanal, derivación a médico para evaluar tratamiento, red de apoyo y teléfonos de urgencia.',
        diagnoses: [{ code: 'F32.9' }, { code: 'F41.9' }],
        vitals: {
          weightKg: 60,
          heightCm: 165,
          systolicMmHg: 112,
          diastolicMmHg: 72,
          heartRateBpm: 92,
        },
      },
      {
        daysAgo: 13,
        by: 'physician-1',
        symptoms: 'Siguen el desgano y el insomnio.',
        subjective: 'Acude a psicoterapia. Acepta iniciar un medicamento.',
        objective: 'Examen físico normal. Sin ideación suicida.',
        assessment: 'Episodio depresivo en tratamiento.',
        plan: 'Sertralina 50 mg en la mañana, control en dos semanas y mantener la psicoterapia.',
        diagnoses: [{ code: 'F32.9' }],
        vitals: {
          weightKg: 60,
          heightCm: 165,
          systolicMmHg: 110,
          diastolicMmHg: 70,
          heartRateBpm: 88,
        },
        prescription: {
          type: 'CHRONIC',
          delivery: 'DELIVERED',
          items: [tablets('SERTRALINA-50', 1, 24, 90)],
        },
      },
    ],
    upcoming: [
      { inDays: 0, by: 'physician-1' },
      { inDays: 7, by: 'psychologist-1' },
    ],
    vaccines: [{ code: 'COVID19', daysAgo: 1400 }],
  },
  {
    key: 'daniela',
    firstName: 'Daniela',
    lastName: 'Soto Contreras',
    sex: 'FEMALE',
    age: { years: 31, months: 4 },
    rut: 32_058_139,
    insurance: ['FONASA', 'B'],
    background: {
      habits: 'No fuma desde que supo del embarazo.',
      other: 'Segundo embarazo; una pérdida anterior. Cursa las 30 semanas.',
      familyHistory: [['MOTHER', 'Diabetes gestacional']],
    },
    problems: [
      { code: 'Z34.9', since: { years: 30, months: 9 } },
      { code: 'O99.0', since: { years: 31, months: 3 } },
    ],
    encounters: [
      {
        daysAgo: 5,
        by: 'midwife-1',
        symptoms: 'Cansancio y acidez. Siente los movimientos del bebé.',
        subjective:
          'Come poca carne. Pregunta por el parto y por la lactancia.',
        objective:
          'Altura uterina 29 cm, latidos fetales 144 por minuto, sin edema. Hemoglobina 10,4 g/dL.',
        assessment: 'Embarazo de 30 semanas con anemia leve.',
        plan: 'Sulfato ferroso y ácido fólico, vacuna dTpa y preparación para el parto. Consultar ante sangrado, pérdida de líquido, dolor o menos movimientos.',
        diagnoses: [{ code: 'Z34.9' }, { code: 'O99.0' }],
        vitals: {
          weightKg: 71,
          heightCm: 160,
          systolicMmHg: 106,
          diastolicMmHg: 66,
          heartRateBpm: 88,
          temperatureC: 36.6,
          temperatureSite: 'AXILLARY',
        },
        prescription: {
          type: 'MATERNAL',
          delivery: 'PENDING',
          items: [
            tablets('HIERRO-200', 1, 24, 60),
            tablets('ACIDO-FOLICO-1', 1, 24, 60),
          ],
        },
      },
    ],
    upcoming: [{ inDays: 14, by: 'midwife-1' }],
    controls: [
      {
        daysAgo: 33,
        performedBy: 'MIDWIFE',
        observations: 'Control prenatal de las 26 semanas sin novedades.',
      },
      {
        daysAgo: 5,
        performedBy: 'MIDWIFE',
        observations:
          'Control prenatal de las 30 semanas. Se indica hierro y se cita a vacunar.',
      },
    ],
    vaccines: [
      { code: 'INFLUENZA', daysAgo: 150 },
      { code: 'COVID19', daysAgo: 150 },
    ],
    pendingVaccines: [{ code: 'DTPA', inDays: 0 }],
  },
];
