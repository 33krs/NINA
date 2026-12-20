# Encounter diagnoses (CIE-10)

An encounter carries a list of diagnoses: one **principal** and the rest **secondary**. A list is optional; an encounter may have none.

## The catalog

**Assumption:** the catalog is a practice subset of frequent primary-care CIE-10 codes, kept as a constant in the API (`diagnosis-catalog.ts`), not the whole classification and not a table. The names paraphrase the CIE-10 titles in Spanish. Adding a code is a code change.

`GET /diagnoses?search=` searches it, for the clinical roles:

- by the start of the code (`e11`, `E11.9`) or by the words of the name, accents and case ignored (`hipertension esencial`); every word must appear;
- the code matches come first, then the name matches, each in code order;
- at most 20 answers; with no text, the first 20 of the catalog;
- `search` is at most 100 characters; any other parameter, or a repeated `search`, answers 400.

The answer is `{ "data": [{ "code": "I10", "name": "Hipertensión esencial (primaria)" }] }`.

## What the database guarantees

The table `EncounterDiagnosis` holds `encounterId`, `code` and `isPrincipal`. It is a new table: no existing table or row changes.

- the code has the CIE-10 shape (a letter, two digits, optionally a dot and one or two digits: `J00`, `E11.9`), checked by `EncounterDiagnosis_code_check`;
- a code appears once per encounter (`@@unique([encounterId, code])`);
- at most one principal per encounter (`EncounterDiagnosis_one_principal_key`, a partial unique index that Prisma cannot declare in `schema.prisma`);
- deleting an encounter deletes its diagnoses (encounters are not deleted by the application).

Which codes are valid is the catalog's job, not the database's: a migration is not needed to add one.

Rollback of the migration loses every recorded diagnosis (`DROP TABLE "EncounterDiagnosis"`).
