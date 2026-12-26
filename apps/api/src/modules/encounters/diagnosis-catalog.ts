/**
 * The diagnoses an encounter can carry (docs/encounter-diagnosis.md).
 *
 * ASSUMPTION: a practice subset of frequent primary-care CIE-10 codes, not the
 * whole classification, and the names paraphrase the CIE-10 titles in Spanish.
 * The database only checks the shape of a code; this list says which codes the
 * application accepts.
 */
export interface Diagnosis {
  code: string;
  name: string;
}

/** The shape of a CIE-10 code, as the database check spells it: `J00`, `E11.9`. */
export const DIAGNOSIS_CODE_PATTERN = /^[A-Z][0-9]{2}(\.[0-9]{1,2})?$/;

/** How many diagnoses a search answers at most. */
export const DIAGNOSIS_SEARCH_LIMIT = 20;

/** Sorted by code: the search answers in this order. */
export const DIAGNOSIS_CATALOG: readonly Diagnosis[] = [
  {
    code: 'A09',
    name: 'Diarrea y gastroenteritis de presunto origen infeccioso',
  },
  { code: 'B34.9', name: 'Infección viral, no especificada' },
  {
    code: 'D50.9',
    name: 'Anemia por deficiencia de hierro, sin otra especificación',
  },
  { code: 'E03.9', name: 'Hipotiroidismo, no especificado' },
  { code: 'E11.9', name: 'Diabetes mellitus tipo 2, sin complicaciones' },
  { code: 'E66.9', name: 'Obesidad, no especificada' },
  { code: 'E78.5', name: 'Hiperlipidemia, no especificada' },
  { code: 'F32.0', name: 'Episodio depresivo leve' },
  { code: 'F41.9', name: 'Trastorno de ansiedad, no especificado' },
  { code: 'F51.0', name: 'Insomnio no orgánico' },
  { code: 'G43.9', name: 'Migraña, no especificada' },
  { code: 'H10.1', name: 'Conjuntivitis atópica aguda' },
  { code: 'H66.9', name: 'Otitis media, no especificada' },
  { code: 'I10', name: 'Hipertensión esencial (primaria)' },
  {
    code: 'I25.9',
    name: 'Enfermedad isquémica crónica del corazón, no especificada',
  },
  { code: 'I50.9', name: 'Insuficiencia cardíaca, no especificada' },
  { code: 'J00', name: 'Rinofaringitis aguda (resfriado común)' },
  { code: 'J02.9', name: 'Faringitis aguda, no especificada' },
  { code: 'J03.9', name: 'Amigdalitis aguda, no especificada' },
  {
    code: 'J06.9',
    name: 'Infección aguda de las vías respiratorias superiores, no especificada',
  },
  { code: 'J18.9', name: 'Neumonía, no especificada' },
  { code: 'J20.9', name: 'Bronquitis aguda, no especificada' },
  { code: 'J30.2', name: 'Otra rinitis alérgica estacional' },
  { code: 'J30.4', name: 'Rinitis alérgica, no especificada' },
  {
    code: 'J44.9',
    name: 'Enfermedad pulmonar obstructiva crónica, no especificada',
  },
  { code: 'J45.9', name: 'Asma, no especificada' },
  {
    code: 'K21.9',
    name: 'Enfermedad por reflujo gastroesofágico sin esofagitis',
  },
  { code: 'K29.7', name: 'Gastritis, no especificada' },
  { code: 'K30', name: 'Dispepsia' },
  { code: 'K59.0', name: 'Estreñimiento' },
  { code: 'L20.9', name: 'Dermatitis atópica, no especificada' },
  { code: 'L30.9', name: 'Dermatitis, no especificada' },
  { code: 'M25.5', name: 'Dolor articular' },
  { code: 'M54.5', name: 'Lumbago' },
  { code: 'M79.1', name: 'Mialgia' },
  { code: 'N39.0', name: 'Infección de vías urinarias, sitio no especificado' },
  { code: 'R05', name: 'Tos' },
  { code: 'R10.4', name: 'Otros dolores abdominales y los no especificados' },
  { code: 'R50.9', name: 'Fiebre, no especificada' },
  { code: 'R51', name: 'Cefalea' },
  { code: 'Z00.0', name: 'Examen médico general' },
  { code: 'Z00.1', name: 'Examen de salud de rutina del niño' },
  { code: 'Z34.9', name: 'Supervisión de embarazo normal, no especificado' },
];

const BY_CODE = new Map(
  DIAGNOSIS_CATALOG.map((diagnosis) => [diagnosis.code, diagnosis]),
);

/** The diagnosis with exactly this code, or undefined. */
export function diagnosisByCode(code: string): Diagnosis | undefined {
  return BY_CODE.get(code);
}

/** A stored code as it is answered, with its name of the catalog. */
export const namedDiagnosis = (code: string | null | undefined) =>
  code ? { code, name: diagnosisByCode(code)?.name ?? '' } : null;

/** Lowercase and without accents, so "HIPERTENSIÓN" finds "Hipertensión". */
const plain = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Searches by the start of the code or by the words of the name (every word
 * must appear, accents and case ignored). The code matches come first. With no
 * text it answers the first diagnoses of the catalog.
 */
export function searchDiagnoses(search?: string): Diagnosis[] {
  const words = plain(search ?? '')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0)
    return DIAGNOSIS_CATALOG.slice(0, DIAGNOSIS_SEARCH_LIMIT);
  const text = words.join(' ');
  const byCode = DIAGNOSIS_CATALOG.filter((diagnosis) =>
    plain(diagnosis.code).startsWith(text),
  );
  const byName = DIAGNOSIS_CATALOG.filter(
    (diagnosis) =>
      !byCode.includes(diagnosis) &&
      words.every((word) => plain(diagnosis.name).includes(word)),
  );
  return [...byCode, ...byName].slice(0, DIAGNOSIS_SEARCH_LIMIT);
}
