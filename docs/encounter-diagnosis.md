# Encounter diagnoses (CIE-10)

An encounter carries a list of diagnoses: one **principal** and the rest **secondary**. A list is optional; an encounter may have none.

## The catalog

The catalog is the **CIE-10 of Chile** (MINSAL/DEIS, 2018) for adults, about 8,800 codes, kept in the API as constants, not as a table. Adding or changing one is a code change.

- **Source:** the tabular list the R package [`ciecl`](https://cran.r-project.org/package=ciecl) 1.0.0 publishes from the Centro FIC Chile of DEIS (MIT, Copyright 2025 Rodolfo Tasso Suazo). `apps/api/scripts/build-diagnosis-catalog.cjs` turns it into `diagnosis-catalog-data.ts`; it checks the file's SHA-256, and its header says how to run it.
- **Assumption, what an adult can have:** left out are the perinatal chapter (P), the external causes (V–Y, how something happened), the reserved `U` codes and the codes that only fit children. `COVID-19` (`U07.1`, `U07.2`) and Zika (`U06.9`) are added: they are newer than the source or in a reserved range.
- **Titles:** the source is in capitals with accents missing here and there. The script writes them in sentence case and restores accents with `scripts/fixtures/diagnosis-spelling.json`. **This is a best effort, not a proofread text**: check a title against the official classification before any real use.
- **Frequent ones:** the 43 primary-care codes of the practice (`FREQUENT_DIAGNOSES`) keep their own shorter names and are offered first.

`GET /diagnoses?search=` searches it, for the clinical roles:

- by the start of the code (`e11`, `E11.9`) or by the words of the name, accents and case ignored (`hipertension esencial`); every word must appear; `E10` and `E11` are also found as `tipo 1` and `tipo 2`;
- a name written in full comes first, then the code matches, the frequent ones, the names where every word starts a word, and the rest, each group in code order;
- at most 20 answers; with no text, the first 20 frequent ones;
- `search` is at most 100 characters; any other parameter, or a repeated `search`, answers 400.

The answer is `{ "data": [{ "code": "I10", "name": "Hipertensión esencial (primaria)" }] }`.

## One that is not in the catalog

A diagnosis the catalog does not have is **written by hand**: a `text` in place of the `code`, 1 to 200 characters, kept as written except for spaces around it or doubled. One that is the code or the name of a catalog entry, accents and case ignored, is refused: it must be sent as its code. An encounter keeps a written one it already has even if the catalog now has that name. A paper prescription may likewise repeat one the patient already has written, on a prescription or an encounter, so copying an old prescription keeps working. Encounters, patient problems (`docs/health-problems.md`) and paper prescriptions (`docs/prescriptions.md`) take it. It is answered with `code: null` and the text as its `name`, and the database holds exactly one of the two. It has no code, so it never counts for GES nor for the risk; the reports by diagnosis list it as written, taking the same text in any case as one.

## What the database guarantees

The table `EncounterDiagnosis` holds `encounterId`, `code` or `text`, and `isPrincipal`. The table was new. The written diagnoses (`20261231240000_written_diagnosis`) later alter it, `HealthProblem` and `Prescription`, without changing their rows.

- each row has a code or a `text`, never both (`EncounterDiagnosis_written_check`), and a text appears once per encounter in any case (`EncounterDiagnosis_encounterId_text_key`);
- the code has the CIE-10 shape (a letter, two digits, optionally a dot and one or two digits: `J00`, `E11.9`), checked by `EncounterDiagnosis_code_check`;
- a code appears once per encounter (`@@unique([encounterId, code])`);
- at most one principal per encounter (`EncounterDiagnosis_one_principal_key`, a partial unique index that Prisma cannot declare in `schema.prisma`);
- deleting an encounter deletes its diagnoses (encounters are not deleted by the application).

Which codes are valid is the catalog's job, not the database's: a migration is not needed to add one.

_Rolling back._ Deploy the revert of the service first, so nothing reads or writes the table. Undoing the migration loses every recorded diagnosis (`DROP TABLE "EncounterDiagnosis"`). Do it with a new forward migration once the revert is live: dropping the table by hand leaves the migration recorded as applied in `_prisma_migrations`, so a later `prisma migrate deploy` answers "No pending migrations" and does not recreate it, and `prisma migrate resolve --rolled-back` is refused (`P3012`) for a migration that was applied, as for `20261212200000_patient_search_unaccent` (see `apps/api/README.md`). The code before this feature runs fine on a database without the table.

The written diagnoses are undone first, and only while none was written by hand, since `code` cannot be made required again: the steps are at the top of their migration.

## Writing the list

`POST /encounters` and `PATCH /encounters/:id` take an optional `diagnoses`: a list of `{ "code": "E11.9", "isPrincipal": true }`, or `{ "text": "...", "isPrincipal": false }` for one written by hand.

- It **replaces** the whole list the encounter has. `[]` clears it; leaving it out keeps it as it was; `null` is a 400.
- A non-empty list has **exactly one principal**, no repeated code nor text (in any case), and at most **10** entries (an assumption); every entry has a code of the catalog or a text, not both.
- A list that breaks a rule answers 400 `VALIDATION_FAILED` and names the field (`diagnoses.1.code`, or `diagnoses`), before anything is read or written. A body of the wrong shape (`code` or `text` that is not a string, `isPrincipal` as text, another key) is a 400 too.
- The rules of the encounter hold: a **completed** encounter answers 409 `ENCOUNTER_COMPLETED`, a **passive** patient 409 `PATIENT_PASSIVE`, and the list stays as it was. An edit may complete the encounter and write its diagnoses at once; after that both are frozen.
- **Completing needs a diagnosis.** A write that leaves the encounter `COMPLETED` (`POST /encounters` or `PATCH /encounters/:id` with `status: "COMPLETED"`) must leave it with at least one diagnosis: the list it sends, or, when an edit sends none, the ones the encounter already has. Otherwise it answers 400 `VALIDATION_FAILED` with `field: "diagnoses"` and the message `diagnoses must have at least one entry to complete the encounter`, and writes nothing. A create, or an edit that sends `[]`, is refused before anything is read. An edit that sends no list is checked inside its transaction: the guarded `UPDATE` takes the row lock first, and the diagnoses it returns, read after that lock, are the ones counted. The error rolls the write back, so the status stays as it was, and a clear of the list that is in flight is waited for: **a completion and a clear of the list never leave a completed encounter with no diagnosis**. A completed encounter still answers 409 `ENCOUNTER_COMPLETED` first, except for a body that sends a list breaking the rules of the list, `[]` together with `status: "COMPLETED"` included: that is refused with the 400 before anything is read, as every list that breaks them always was. The edit runs at `READ COMMITTED` (set explicitly, not left to the database default), because the invariant needs the diagnoses read after the row lock to be the committed ones; under a stricter default the first read would pin a snapshot that a clear in flight has already changed. The other statuses (`SCHEDULED`, `IN_PROGRESS`, `CANCELLED`) need none, and their list can still be cleared. No error code was added.
- **Encounters recorded before this rule** that are completed and have no diagnosis are left as they are: no migration and no backfill; they stay completed and frozen. The seed already gives every encounter its diagnoses.
- The write is one transaction. It share-locks the patient row first, like every write of the patient, and then locks the encounter row (`FOR NO KEY UPDATE`, the lock an `UPDATE` takes), so two replacements of the same encounter run one after the other instead of interleaving a delete and an insert.

## Reading it

Every encounter the API answers (`POST /encounters`, `PATCH /encounters/:id`, `GET /patients/:id/encounters`) has `diagnoses: [{ "code", "name", "isPrincipal" }]`: the principal first, then by code, then the written ones by their text, and `[]` when it has none. The name comes from the catalog when the answer is built, so it is not stored. Nothing else in those answers changes.

## In the app

- **Form** (new encounter and edit): a "Diagnósticos" fieldset lists the chosen diagnoses with a radio that marks the principal and a "Quitar" button each. "Buscar diagnóstico por código o nombre" lists the matches of the catalog while it is typed, from two letters on; a click, or the arrow keys and Enter, adds one (Enter never submits the form). One already chosen is marked and cannot be added again, and the search is disabled when the list has ten.
- **Writing one.** When what was typed is not the code nor the name of a match, the last option is "Agregar «…» tal como está escrito". The same search, with the same option, serves the pathologies of the sheet and of a new patient, and the paper prescription.
- The first diagnosis added is the principal. **Removing the principal leaves none chosen**: which one is the principal is a clinical decision, so the form asks the user to mark one ("Marca cuál es el diagnóstico principal.") and does not save until then. The form checks the same rules as the API (one principal, no repeat, at most ten) before sending.
- **Completing needs a diagnosis.** The form does not save the status "Completado" with no diagnoses, on a new encounter or on an edit (even when the list did not change: the saved one counts), and says so under the diagnoses: "Para completar el encuentro, agrega al menos un diagnóstico." Another status saves with none. If the API refuses a completion for that reason (the list was cleared from another tab since the form was opened) the form shows the same message instead of the generic one. The real-browser suite proves the refusal and that nothing is stored; the message of the API refusal is covered by the library tests only.
- **Completing locks the encounter.** While "Completado" is chosen the form says "Al completar el encuentro ya no podrás editarlo ni agregar recetas." It only warns: the encounter can still be saved.
- An edit sends `diagnoses` only when the list changed (in any order), so a list saved from another tab is not written back by an edit that only touched the text; a cleared list is sent as `[]`. A new encounter with no diagnoses omits the field.
- **Symptoms:** an encounter also takes `symptoms`, optional free text for what the patient reports, on `POST` and `PATCH /encounters`. The form asks for it before the SOAP sections and the sheet shows it first. It follows the rules of the SOAP text.
- **Sheet:** each encounter of the history shows a "Diagnósticos" row after the SOAP sections, one line per diagnosis (`E11.9 · Diabetes mellitus tipo 2, sin complicaciones (principal)`).

## Seed

`npm --workspace @nina/api run seed` (`apps/api/src/seed`) gives every seeded encounter its diagnoses (S8):

- the **principal** is the CIE-10 code of the clinical case that wrote the SOAP text (`SeedCase.diagnosis`, e.g. "Hipertensión arterial en control" → `I10`, "Niño sano" → `Z00.1`);
- every **third** encounter, by its position in the plan, also gets a secondary from `SECONDARY_DIAGNOSES` (`E78.5`, `E66.9`, `I10`, `K21.9`), rotating, and skipping the one that is already its principal;
- no random number is drawn, so **every other row and id of the dataset is unchanged** (checked by comparing the plan of three option sets before and after: identical once the new rows are left out). A database seeded before this feature gets just the new rows when the same options run again (`skipDuplicates`, ids by name);
- the `SEED_COMPLETED` line is unchanged (the diagnoses are not one of its counts), and the isolated PostgreSQL 15 seed suite checks each encounter has exactly one principal, the same assessment has the same principal code, some encounters have a secondary, and a second run writes nothing.

**Not modeled:** GES, REM, and the G0-G3 risk derived from the diagnoses.
