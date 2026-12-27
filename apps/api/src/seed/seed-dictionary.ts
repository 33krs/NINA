/*
 * Word lists of the seed. Names are common dictionary names, addresses name
 * streets and sectors that say they are fictitious, and the clinical texts are
 * generic training cases: nothing here describes a real person.
 */

export const FIRST_NAMES = [
  'Agustín',
  'Alonso',
  'Amanda',
  'Antonia',
  'Benjamín',
  'Camila',
  'Catalina',
  'Clara',
  'Cristóbal',
  'Daniela',
  'Diego',
  'Elena',
  'Emilia',
  'Felipe',
  'Fernanda',
  'Florencia',
  'Gabriel',
  'Ignacia',
  'Isidora',
  'Javiera',
  'Joaquín',
  'Josefa',
  'Juan',
  'Laura',
  'Lucas',
  'Lucía',
  'Magdalena',
  'Martín',
  'Mateo',
  'Matías',
  'Maximiliano',
  'Pedro',
  'Rocío',
  'Sebastián',
  'Sofía',
  'Tomás',
  'Trinidad',
  'Valentina',
  'Vicente',
  'Victoria',
] as const;

export const SURNAMES = [
  'Araya',
  'Bravo',
  'Cáceres',
  'Castillo',
  'Contreras',
  'Díaz',
  'Espinoza',
  'Flores',
  'Fuentes',
  'Gómez',
  'González',
  'Gutiérrez',
  'Hernández',
  'Herrera',
  'Jara',
  'López',
  'Martínez',
  'Morales',
  'Muñoz',
  'Núñez',
  'Olivares',
  'Pérez',
  'Pizarro',
  'Reyes',
  'Riquelme',
  'Rojas',
  'Saavedra',
  'Sánchez',
  'Sepúlveda',
  'Silva',
  'Soto',
  'Tapia',
  'Torres',
  'Valenzuela',
  'Vargas',
  'Vega',
  'Vergara',
  'Yáñez',
  'Zamora',
  'Zúñiga',
] as const;

export const STREETS = [
  'Pasaje Ficticio',
  'Calle Ejemplo',
  'Avenida Simulación',
  'Pasaje Práctica',
  'Calle de Prueba',
  'Avenida Demostración',
  'Pasaje Ensayo',
  'Calle Modelo',
] as const;

export const SECTORS = [
  'Villa Práctica',
  'Población Ejemplo',
  'Barrio Demostración',
  'Sector Simulado',
  'Villa Ensayo',
  'Población Modelo',
] as const;

export interface SeedMedication {
  readonly key: string;
  readonly name: string;
  readonly strength: string;
  readonly form: string;
  readonly activePrinciple: string;
}

export const MEDICATIONS: readonly SeedMedication[] = [
  {
    key: 'PARACETAMOL-500',
    name: 'Paracetamol',
    strength: '500 mg',
    form: 'comprimidos',
    activePrinciple: 'Paracetamol',
  },
  {
    key: 'IBUPROFENO-400',
    name: 'Ibuprofeno',
    strength: '400 mg',
    form: 'comprimidos',
    activePrinciple: 'Ibuprofeno',
  },
  {
    key: 'AMOXICILINA-500',
    name: 'Amoxicilina',
    strength: '500 mg',
    form: 'cápsulas',
    activePrinciple: 'Amoxicilina',
  },
  {
    key: 'LOSARTAN-50',
    name: 'Losartán',
    strength: '50 mg',
    form: 'comprimidos',
    activePrinciple: 'Losartán potásico',
  },
  {
    key: 'ENALAPRIL-10',
    name: 'Enalapril',
    strength: '10 mg',
    form: 'comprimidos',
    activePrinciple: 'Enalapril maleato',
  },
  {
    key: 'AMLODIPINO-5',
    name: 'Amlodipino',
    strength: '5 mg',
    form: 'comprimidos',
    activePrinciple: 'Amlodipino',
  },
  {
    key: 'METFORMINA-850',
    name: 'Metformina',
    strength: '850 mg',
    form: 'comprimidos',
    activePrinciple: 'Metformina clorhidrato',
  },
  {
    key: 'ATORVASTATINA-20',
    name: 'Atorvastatina',
    strength: '20 mg',
    form: 'comprimidos',
    activePrinciple: 'Atorvastatina',
  },
  {
    key: 'AAS-100',
    name: 'Ácido acetilsalicílico',
    strength: '100 mg',
    form: 'comprimidos',
    activePrinciple: 'Ácido acetilsalicílico',
  },
  {
    key: 'SALBUTAMOL-100',
    name: 'Salbutamol',
    strength: '100 mcg',
    form: 'inhalador',
    activePrinciple: 'Salbutamol',
  },
  {
    key: 'OMEPRAZOL-20',
    name: 'Omeprazol',
    strength: '20 mg',
    form: 'cápsulas',
    activePrinciple: 'Omeprazol',
  },
  {
    key: 'LORATADINA-10',
    name: 'Loratadina',
    strength: '10 mg',
    form: 'comprimidos',
    activePrinciple: 'Loratadina',
  },
  {
    key: 'LEVOTIROXINA-100',
    name: 'Levotiroxina',
    strength: '100 mcg',
    form: 'comprimidos',
    activePrinciple: 'Levotiroxina sódica',
  },
  {
    key: 'SERTRALINA-50',
    name: 'Sertralina',
    strength: '50 mg',
    form: 'comprimidos',
    activePrinciple: 'Sertralina',
  },
  {
    key: 'CLORFENAMINA-4',
    name: 'Clorfenamina',
    strength: '4 mg',
    form: 'comprimidos',
    activePrinciple: 'Clorfenamina maleato',
  },
];

export interface SeedCase {
  readonly subjective: string;
  readonly objective: string;
  readonly assessment: string;
  /** The CIE-10 code of the assessment, a code of the encounter diagnosis catalog. */
  readonly diagnosis: string;
  readonly plan: string;
  /** Medications prescribed for this case, with the units of each. */
  readonly medications: readonly { key: string; quantity: number }[];
}

/**
 * Comorbidities some encounters carry as a secondary diagnosis, in the order
 * they are offered: the encounter in position N takes one by its position, with
 * no random draw, skipping the one that is already its principal.
 */
export const SECONDARY_DIAGNOSES: readonly string[] = [
  'E78.5',
  'E66.9',
  'I10',
  'K21.9',
];

export const CASES: readonly SeedCase[] = [
  {
    subjective: 'Tos y fiebre de tres días',
    objective:
      'Temperatura 38,2 °C, faringe congestiva, murmullo pulmonar conservado',
    assessment: 'Infección respiratoria alta',
    diagnosis: 'J06.9',
    plan: 'Paracetamol cada 8 horas por 3 días; consultar si la fiebre persiste',
    medications: [{ key: 'PARACETAMOL-500', quantity: 9 }],
  },
  {
    subjective: 'Dolor de garganta y fiebre',
    objective: 'Amígdalas con exudado, adenopatías cervicales sensibles',
    assessment: 'Faringoamigdalitis bacteriana',
    diagnosis: 'J03.9',
    plan: 'Amoxicilina por 10 días y paracetamol si hay fiebre',
    medications: [
      { key: 'AMOXICILINA-500', quantity: 30 },
      { key: 'PARACETAMOL-500', quantity: 9 },
    ],
  },
  {
    subjective: 'Control de hipertensión, sin síntomas',
    objective: 'Presión arterial 138/86 mmHg, frecuencia cardiaca 72',
    assessment: 'Hipertensión arterial en control',
    diagnosis: 'I10',
    plan: 'Mantener losartán; control en 3 meses',
    medications: [{ key: 'LOSARTAN-50', quantity: 30 }],
  },
  {
    subjective: 'Control de diabetes, refiere buena adherencia',
    objective: 'Glicemia capilar 142 mg/dL, peso estable',
    assessment: 'Diabetes mellitus tipo 2 en control',
    diagnosis: 'E11.9',
    plan: 'Mantener metformina y atorvastatina; exámenes en 3 meses',
    medications: [
      { key: 'METFORMINA-850', quantity: 60 },
      { key: 'ATORVASTATINA-20', quantity: 30 },
    ],
  },
  {
    subjective: 'Dolor lumbar después de un esfuerzo',
    objective: 'Contractura paravertebral, sin déficit neurológico',
    assessment: 'Lumbago mecánico agudo',
    diagnosis: 'M54.5',
    plan: 'Ibuprofeno por 5 días, calor local y reposo relativo',
    medications: [{ key: 'IBUPROFENO-400', quantity: 15 }],
  },
  {
    subjective: 'Estornudos y picazón nasal en primavera',
    objective: 'Mucosa nasal pálida, sin fiebre',
    assessment: 'Rinitis alérgica estacional',
    diagnosis: 'J30.2',
    plan: 'Loratadina diaria por 30 días',
    medications: [{ key: 'LORATADINA-10', quantity: 30 }],
  },
  {
    subjective: 'Silbido al respirar y tos nocturna',
    objective: 'Sibilancias espiratorias, saturación 96 %',
    assessment: 'Crisis asmática leve',
    diagnosis: 'J45.9',
    plan: 'Salbutamol 2 inhalaciones cada 6 horas; control en 48 horas',
    medications: [{ key: 'SALBUTAMOL-100', quantity: 1 }],
  },
  {
    subjective: 'Ardor en el estómago después de comer',
    objective: 'Dolor epigástrico leve a la palpación',
    assessment: 'Dispepsia',
    diagnosis: 'K30',
    plan: 'Omeprazol por 30 días y medidas dietéticas',
    medications: [{ key: 'OMEPRAZOL-20', quantity: 30 }],
  },
  {
    subjective: 'Control de hipotiroidismo',
    objective: 'Paciente sin signos clínicos de disfunción tiroidea',
    assessment: 'Hipotiroidismo en tratamiento',
    diagnosis: 'E03.9',
    plan: 'Mantener levotiroxina; TSH en 6 meses',
    medications: [{ key: 'LEVOTIROXINA-100', quantity: 30 }],
  },
  {
    subjective: 'Ánimo bajo y dificultad para dormir hace un mes',
    objective: 'Afecto disminuido, sin ideación de riesgo',
    assessment: 'Episodio depresivo leve',
    diagnosis: 'F32.0',
    plan: 'Sertralina y derivación a psicología; control en 4 semanas',
    medications: [{ key: 'SERTRALINA-50', quantity: 30 }],
  },
  {
    subjective: 'Control cardiovascular, sin molestias',
    objective: 'Presión arterial 128/80 mmHg',
    assessment: 'Prevención secundaria cardiovascular',
    diagnosis: 'I25.9',
    plan: 'Mantener ácido acetilsalicílico, enalapril y amlodipino',
    medications: [
      { key: 'AAS-100', quantity: 30 },
      { key: 'ENALAPRIL-10', quantity: 60 },
      { key: 'AMLODIPINO-5', quantity: 30 },
    ],
  },
  {
    subjective: 'Control de niño sano',
    objective:
      'Peso y talla en percentiles normales, desarrollo acorde a la edad',
    assessment: 'Niño sano',
    diagnosis: 'Z00.1',
    plan: 'Control según calendario; refuerzo de alimentación saludable',
    medications: [],
  },
  {
    subjective: 'Control preventivo del adulto',
    objective: 'Examen físico sin hallazgos',
    assessment: 'Adulto sano',
    diagnosis: 'Z00.0',
    plan: 'Exámenes preventivos y control anual',
    medications: [],
  },
  {
    subjective: 'Picazón ocular y lagrimeo',
    objective: 'Conjuntiva levemente hiperémica, sin secreción',
    assessment: 'Conjuntivitis alérgica',
    diagnosis: 'H10.1',
    plan: 'Clorfenamina por 5 días; consultar si hay secreción',
    medications: [{ key: 'CLORFENAMINA-4', quantity: 15 }],
  },
];
