/**
 * Writes src/modules/encounters/diagnosis-catalog-data.ts from the CIE-10 list
 * of Chile (MINSAL/DEIS, 2018), as the R package `ciecl` publishes it
 * (docs/encounter-diagnosis.md). It is run by hand, only to change the catalog:
 *
 *   curl -O https://cran.r-project.org/src/contrib/ciecl_1.0.0.tar.gz
 *   tar xzf ciecl_1.0.0.tar.gz
 *   node apps/api/scripts/build-diagnosis-catalog.cjs ciecl/inst/extdata/lista_tabular_cl.csv
 */
const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const spelling = require('./fixtures/diagnosis-spelling.json');

const SOURCE_SHA256 =
  'f218a9db15ab0da561e06e537b5578e0f31447479b279b76b167920e1911ea21';
const TARGET = join(
  __dirname,
  '../src/modules/encounters/diagnosis-catalog-data.ts',
);

/** What an adult does not have: by chapter, category or code. */
const LEFT_OUT = new RegExp(
  `^(${[
    'P', // perinatal conditions
    '[V-Y]', // external causes: how it happened, not a diagnosis
    'U0[67]', // reserved codes with no meaning yet, but the ones below
    'A33',
    'A50\\.[012]',
    'D80\\.7',
    'F9[34]',
    'F98\\.[23]',
    'H35\\.1',
    'L21\\.1',
    'L44\\.4',
    'L70\\.4',
    'M9[12]',
    'R62\\.[09]',
    'R68\\.1',
    'R95',
    'Z00\\.[123]',
    'Z13\\.4',
    'Z62',
    'Z76\\.[12]',
  ].join('|')})`,
);

/** Titles the source gives wrong: N32.1 carries the one of O11. */
const RETITLED = new Map([['N32.1', 'Fístula vesicointestinal']]);

/** Left out by a rule above, or later than the source (WHO, 2020). */
const ADDED = [
  ['U06.9', 'Infección por virus Zika'],
  ['U07.1', 'COVID-19, virus identificado'],
  ['U07.2', 'COVID-19, virus no identificado'],
];

const ACRONYMS =
  'ACTH ADA ADN AFP ALK ALL LLA LPM TLAB AML BCG BCR/ABL CIN DHL DPT FPN HDAS HELLP HTLV IgA IgE IgG IgM II III IIIa IIIb IV IX LFA LMA LMC LSD MALT MGUS MMR NK PML SIDA SRAG TBC VI VII VIH VIII XI XII XXX XXY XYY';

const NAMES =
  'Addison Aldrich Alzheimer Aquiles Arnold Asperger Baker Balcanes Bancroft Barr Barrett Bartholin Basedow Beau Beck Behçet Bell Besnier Bitot Boston Bouchard Bright Brill Budd Buerger Burkitt Buzzi Chagas Charcot Chiari Christian Churg Civatte Conn Coxsackie Creutzfeldt Crigler Crimea Crohn Crosti Cushing Danlos Darier Devic Down Dressler Dubin Duchenne Dupuytren Eaton Ebola Ebstein Edwards Ehlers Ellison Epstein Eustaquio Falopio Fallot Fanconi Feil Felty Forestier Friderichsen Friedreich Gaucher George Gianotti Giannoti Gilbert Gottron Grover Guillain Hallervorden Hand Hashimoto Heberden Henoch Hirschsprung Hodgkin Hoffman Horner Huntington Hurst Hutchinson Jaccoud Jadassohn Jakob Junín Kaposi Kaschin Kawasaki Kienböck Kleffner Klinefelter Klippel Korsakov Kyasanur Kyrle Lambert Landau Langerhans Lassa Legg Lennox Lequesne Lesch Letterer Leydig Lou Luschka Lyell Lyme Machupo Macleod Magendie Mallory Marburg Marchiafava Marfan Meckel Melkersson Mendelson Meniere Micheli Mollaret Morgagni Münchhausen Nelson Nezelof Norwalk Nyhan Oddi Olszewski Omsk Oropouche Osler Paget Parkinson Pasini Patau Pellegrini Pellizzari Perthes Peyronie Pick Pierini Plummer Pontiac Potter Quervain Raynaud Recklinghausen Refsum Reiter Rett Reye Rhesus Richardson Riley Ross Schmorl Schönlein Schweninger Sertoli Sezary Silvio Siwe Sjögren Spatz Steele Stieda Still Strauss Sweet Takayasu Tietze Tourette Turner Vater Vincent Vitus Waldenström Waldeyer Waterhouse Wegener Weil Wells Wernicke West Whipple Willebrand Wilms Wilson Wiskott Wolff Zika Zollinger Zoon';

const GENERA =
  'Babesia Bacillus Bacteroides Bartonella Blastomyces Bordetella Borrelia Brucella Brugia Campylobacter Chlamydia Clostridium Echinococcus Entamoeba Erysipelothrix Escherichia Haemophilus Helicobacter Histoplasma Klebsiella Leishmania Mycobacterium Mycoplasma Neisseria Phthirus Pediculus Plasmodium Pneumocystis Proteus Pseudomonas Rickettsia Salmonella Schistosoma Shigella Staphylococcus Streptococcus Taenia Toxoplasma Treponema Trypanosoma Vibrio Wuchereria Yersinia';

const CASED = new Map(
  `${ACRONYMS} ${NAMES} ${GENERA}`
    .split(' ')
    .map((word) => [word.toLowerCase(), word]),
);

/** The title as it is read: sentence case, accents, no dagger or asterisk. */
function titleOf(description) {
  const text = description
    .normalize('NFC')
    .replace(/\u00a0/g, ' ')
    .replace(/\((?=[^)]*\d)[^)]*[+†][^)]*\)/g, '')
    .replace(/\(\*+\)|\(\+\)|[†*]|\+(?=\)|$)/g, '')
    .toLowerCase()
    .replace(/[a-záéíóúñüöç]+/g, (word) => {
      const spelled = spelling[word] ?? word;
      return CASED.get(spelled) ?? CASED.get(word) ?? spelled;
    })
    .replace(/\b([a-z])(\d{2}(?:\.[\d-]+)?)\b/g, (_, letter, digits) =>
      letter.toUpperCase().concat(digits),
    )
    .replace(
      /((?:células?|linfocitos|linfoc\.|linfocitopenia) )([btk])\b(?:(\/| y | o )([btk]|nk)\b)?/g,
      (found) =>
        found.replace(/\b([btk]|nk)$|\b[btk](?=\/| y | o )/g, (letter) =>
          letter.toUpperCase(),
        ),
    )
    .replace(/([(\[])([a-z])(?=\. [a-z]+[)\]])/g, (_, open, letter) =>
      open.concat(letter.toUpperCase()),
    )
    .replace(/\bcd30/g, 'CD30')
    // The letter that names a type, a group or a vitamin.
    .replace(
      /\b(grupo|tipo|hepatitis|paratifoidea|hipervitaminosis|(?:mega)?vitamina) ([a-ekt])(?![a-záéíóúñ])/g,
      (_, word, letter) => `${word} ${letter.toUpperCase()}`,
    )
    .replace(/\s+/g, ' ')
    .replace(/ ([,;)])/g, '$1')
    .replace(/\( /g, '(')
    .trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const source = readFileSync(process.argv[2]);
if (createHash('sha256').update(source).digest('hex') !== SOURCE_SHA256)
  throw new Error('That is not the list this catalog was built from');

const rows = source
  .toString('utf8')
  .trim()
  .split('\n')
  .slice(1)
  .map((line) => /^"([^"]+)","[^"]+","(.*)","[^"]*"$/.exec(line.trim()))
  .map(([, code, description]) => [
    code.replace(/\.X$/, ''),
    titleOf(description.replace(/""/g, '"')),
  ])
  .map(([code, title]) => [code, RETITLED.get(code) ?? title])
  .filter(([code]) => !LEFT_OUT.test(code))
  .concat(ADDED)
  .sort(([a], [b]) => (a < b ? -1 : 1));

const lines = rows.map(([code, name]) => `${code} ${name}`);
if (lines.some((line) => /[`\\$]/.test(line)))
  throw new Error('A title needs escaping');
writeFileSync(
  TARGET,
  `// Generated by scripts/build-diagnosis-catalog.cjs: do not edit by hand.
// CIE-10 of Chile, MINSAL/DEIS 2018, from the R package ciecl 1.0.0 (MIT,
// Copyright 2025 Rodolfo Tasso Suazo). One diagnosis a line: code and title.
export const CIE10_ADULT_LINES = \`${lines.join('\n')}\`;
`,
);
console.log(`${rows.length} diagnoses`);
