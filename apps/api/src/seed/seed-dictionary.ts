/*
 * The medications of the practice pharmacy: what the twenty patients are
 * prescribed, and a few more to work with.
 */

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
  {
    key: 'TAMSULOSINA-0.4',
    name: 'Tamsulosina',
    strength: '0,4 mg',
    form: 'cápsulas',
    activePrinciple: 'Tamsulosina',
  },
  {
    key: 'HIERRO-200',
    name: 'Sulfato ferroso',
    strength: '200 mg',
    form: 'comprimidos',
    activePrinciple: 'Sulfato ferroso',
  },
  {
    key: 'ACIDO-FOLICO-1',
    name: 'Ácido fólico',
    strength: '1 mg',
    form: 'comprimidos',
    activePrinciple: 'Ácido fólico',
  },
  {
    key: 'VITAMINA-D3',
    name: 'Vitamina D3',
    strength: '400 UI',
    form: 'gotas',
    activePrinciple: 'Colecalciferol',
  },
  {
    key: 'HIERRO-GOTAS',
    name: 'Hierro',
    strength: '25 mg/mL',
    form: 'gotas',
    activePrinciple: 'Sulfato ferroso',
  },
  {
    key: 'PARACETAMOL-GOTAS',
    name: 'Paracetamol',
    strength: '100 mg/mL',
    form: 'gotas',
    activePrinciple: 'Paracetamol',
  },
  {
    key: 'PARACETAMOL-JARABE',
    name: 'Paracetamol',
    strength: '120 mg/5 mL',
    form: 'jarabe',
    activePrinciple: 'Paracetamol',
  },
  {
    key: 'AMOXICILINA-SUSPENSION',
    name: 'Amoxicilina',
    strength: '500 mg/5 mL',
    form: 'suspensión',
    activePrinciple: 'Amoxicilina',
  },
  {
    key: 'LORATADINA-JARABE',
    name: 'Loratadina',
    strength: '5 mg/5 mL',
    form: 'jarabe',
    activePrinciple: 'Loratadina',
  },
];
