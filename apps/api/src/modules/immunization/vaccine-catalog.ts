/**
 * The vaccines a patient can be assigned or registered (docs/vaccination-schedule.md,
 * "Catalogue"): those of the calendar of the Programa Nacional de Inmunizaciones
 * 2026 published by the Ministerio de Salud, in its order. The codes are NINA's
 * own, `when` sums up whom the calendar gives it to, and `terms` are other names
 * it can be searched by.
 */
export interface Vaccine {
  code: string;
  name: string;
  when: string;
  terms: string;
}

const vaccine = (
  code: string,
  name: string,
  when: string,
  terms = '',
): Vaccine => ({ code, name, when, terms });

export const VACCINES: readonly Vaccine[] = [
  vaccine('BCG', 'BCG', 'Recién nacido', 'tuberculosis'),
  vaccine('HEPB', 'Hepatitis B', 'Recién nacido'),
  vaccine(
    'HEXAVALENT',
    'Hexavalente',
    '2, 4, 6 y 18 meses',
    'difteria tétanos tos convulsiva coqueluche poliomielitis hib hepatitis b',
  ),
  vaccine(
    'PCV',
    'Neumocócica conjugada',
    '2, 4 y 12 meses; también 6 meses en prematuros',
    'neumococo',
  ),
  vaccine('MENB', 'Meningocócica B', '2, 4 y 18 meses', 'meningococo'),
  vaccine(
    'MMR',
    'Tres Vírica',
    '12 y 36 meses',
    'srp sarampión rubéola parotiditis paperas',
  ),
  vaccine(
    'MENACWY',
    'Meningocócica tetravalente',
    '12 meses',
    'meningococo acwy',
  ),
  vaccine('HEPA', 'Hepatitis A', '18 meses'),
  vaccine('VARICELLA', 'Varicela', '18 y 36 meses', 'peste cristal'),
  vaccine('YELLOW_FEVER', 'Fiebre amarilla', '18 meses, solo en Rapa Nui'),
  vaccine(
    'DTPA',
    'Difteria, tétanos y tos convulsiva (acelular)',
    '1° y 8° básico; gestantes desde la semana 28',
    'dtpa coqueluche embarazo',
  ),
  vaccine('HPV', 'Virus papiloma humano (VPH)', '4° básico'),
  vaccine(
    'PPSV23',
    'Neumocócica polisacárida 23 valente',
    '65 años o más',
    'neumococo adulto mayor',
  ),
  vaccine(
    'INFLUENZA',
    'Influenza',
    'Campaña: grupos objetivo desde los 6 meses',
    'gripe',
  ),
  vaccine(
    'COVID19',
    'COVID-19',
    'Campaña: grupos objetivo desde los 6 meses',
    'coronavirus sars-cov-2',
  ),
  vaccine(
    'RSV',
    'Virus respiratorio sincicial (anticuerpo monoclonal)',
    'Campaña: lactantes',
    'vrs',
  ),
  vaccine(
    'MPOX',
    'Mpox',
    'Dos dosis en personas con alto riesgo de infección',
    'viruela del mono',
  ),
];

const BY_CODE = new Map(VACCINES.map((entry) => [entry.code, entry]));

/** The catalogue vaccine of a code, its case and outer spaces aside. */
export const findVaccine = (code: string): Vaccine | undefined =>
  BY_CODE.get(code.trim().toUpperCase());

/** What a stored code is called: its catalogue name, or what was written. */
export const vaccineName = (code: string): string =>
  findVaccine(code)?.name ?? code;
