import type { ValidationDetail } from '../../common/validation-exception';
import { CIE10_ADULT_LINES } from './diagnosis-catalog-data';

/**
 * The diagnoses an encounter can carry (docs/encounter-diagnosis.md).
 *
 * The CIE-10 of Chile (MINSAL/DEIS) for adults, with a few codes of children,
 * and the frequent ones of primary care found first. ASSUMPTION: which codes an
 * adult can have, and which are frequent, are choices of the practice. The
 * database only checks the shape of a code; this list says which codes the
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

/**
 * The frequent ones of primary care, sorted by code, with names that paraphrase
 * the CIE-10 titles: they are kept over the titles of the whole list.
 */
export const FREQUENT_DIAGNOSES: readonly Diagnosis[] = [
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

const FREQUENT_CODES = new Set(FREQUENT_DIAGNOSES.map(({ code }) => code));

const CIE10_ADULT = CIE10_ADULT_LINES.split('\n').map((line) => {
  const end = line.indexOf(' ');
  return { code: line.slice(0, end), name: line.slice(end + 1) };
});

/** The CIE-10 title of each code: a frequent one is also known by it. */
const TITLES = new Map(CIE10_ADULT.map(({ code, name }) => [code, name]));

/** Every diagnosis, sorted by code. */
export const DIAGNOSIS_CATALOG: readonly Diagnosis[] = [
  ...FREQUENT_DIAGNOSES,
  ...CIE10_ADULT.filter(({ code }) => !FREQUENT_CODES.has(code)),
].sort((a, b) => (a.code < b.code ? -1 : 1));

const BY_CODE = new Map(
  DIAGNOSIS_CATALOG.map((diagnosis) => [diagnosis.code, diagnosis]),
);

/** Lowercase and without accents, so "HIPERTENSIÓN" finds "Hipertensión". */
const plain = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The CIE-10 category of a code, its condition: `E11` of `E11.2`. */
export const categoryOf = (code: string) => code.slice(0, 3);

/** What a category is also called: its CIE-10 title says it in other words. */
const ALSO_CALLED: Readonly<Record<string, string>> = {
  E10: 'tipo 1',
  E11: 'tipo 2',
  F32: 'depresion',
  F33: 'depresion',
};

/** The catalog as it is searched, worked out once. */
const SEARCHABLE = DIAGNOSIS_CATALOG.map((diagnosis) => {
  const { code, name } = diagnosis;
  const frequent = FREQUENT_CODES.has(code);
  // Said in other words than its own name, which a frequent one shortens.
  const title = (frequent && TITLES.get(code)) || name;
  return {
    diagnosis,
    code: plain(code),
    name: plain(name),
    title: plain(title),
    words: plain(
      `${name} ${title === name ? '' : title} ${ALSO_CALLED[categoryOf(code)] ?? ''}`,
    ),
    frequent,
  };
});

/** Every code and name, as a text written by hand is compared to them. */
const SPELLINGS = new Set(
  SEARCHABLE.flatMap(({ code, name, title }) => [code, name, title]),
);

/** The diagnosis with exactly this code, or undefined. */
export function diagnosisByCode(code: string): Diagnosis | undefined {
  return BY_CODE.get(code);
}

/** The most a diagnosis written by hand takes, as the database checks it. */
export const MAX_WRITTEN_DIAGNOSIS = 200;

/** A diagnosis as sent or stored: a code of the list, or a written text. */
export interface DiagnosisRef {
  code?: string | null;
  text?: string | null;
}

/** A written diagnosis as it is kept: no spaces around it nor doubled. */
export const writtenText = (text: string) => text.trim().replace(/\s+/g, ' ');

/** What tells two diagnoses apart: the code, or the text whatever its case. */
export const diagnosisKey = ({ code, text }: DiagnosisRef) =>
  code ?? `~${writtenText(text ?? '').toLowerCase()}`;

/** What to store of a diagnosis: its code, or what was written. */
export const storedDiagnosis = ({
  code,
  text,
}: DiagnosisRef): { code?: string; text?: string } =>
  code ? { code } : { text: writtenText(text ?? '') };

/** A stored diagnosis as it is answered: its name of the list, or as written. */
export const namedDiagnosis = (stored: DiagnosisRef | null | undefined) => {
  const { code = null, text = null } = stored ?? {};
  if (code) return { code, name: diagnosisByCode(code)?.name ?? '' };
  return text ? { code: null, name: text } : null;
};

/**
 * What is wrong with the diagnosis a client names by `codeField` or
 * `textField`, or null: one of the two, a code of the list or a short text. A
 * text already `held` where it is written stays valid: it may be older than the
 * code that now has that name.
 */
export function diagnosisRefViolation(
  { code, text }: DiagnosisRef,
  codeField: string,
  textField: string,
  held: readonly string[] = [],
): ValidationDetail | null {
  if ((code == null) === (text == null))
    return {
      field: codeField,
      message: `${codeField} or ${textField} must be sent, one of the two`,
    };
  if (code != null)
    return diagnosisByCode(code)
      ? null
      : {
          field: codeField,
          message: `${codeField} must be a diagnosis of the catalog`,
        };
  const written = writtenText(text!);
  // Counted by characters, as the database does, not by UTF-16 units.
  const { length } = [...written];
  if (length === 0 || length > MAX_WRITTEN_DIAGNOSIS)
    return {
      field: textField,
      message: `${textField} must have 1 to ${MAX_WRITTEN_DIAGNOSIS} characters`,
    };
  if (held.includes(written)) return null;
  // Without its code it would count neither for GES nor for the risk.
  const sought = plain(written);
  return SPELLINGS.has(sought)
    ? {
        field: textField,
        message: `${textField} must not be a diagnosis of the catalog; send its code`,
      }
    : null;
}

/**
 * Searches by the start of the code or by the words of the name (every word
 * must appear, accents and case ignored). First the name written in full, then
 * the code matches, the frequent ones, the ones where every word starts a word
 * of the name, and the rest; each group in code order. With no text it answers
 * the first of the frequent ones.
 */
export function searchDiagnoses(search?: string): Diagnosis[] {
  const words = plain(search ?? '')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0)
    return FREQUENT_DIAGNOSES.slice(0, DIAGNOSIS_SEARCH_LIMIT);
  const text = words.join(' ');
  const groups: Diagnosis[][] = [[], [], [], [], []];
  for (const entry of SEARCHABLE) {
    if (entry.name === text || entry.title === text)
      groups[0].push(entry.diagnosis);
    else if (entry.code.startsWith(text)) groups[1].push(entry.diagnosis);
    else if (words.every((word) => entry.words.includes(word))) {
      const starts = ` ${entry.words.replace(/[^\p{L}\p{N}]+/gu, ' ')}`;
      const group = entry.frequent
        ? 2
        : words.every((word) => starts.includes(` ${word}`))
          ? 3
          : 4;
      groups[group].push(entry.diagnosis);
    }
  }
  return groups.flat().slice(0, DIAGNOSIS_SEARCH_LIMIT);
}
