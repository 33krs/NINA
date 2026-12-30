# Patient problems (CIE-10)

A patient has a list of **health problems**: CIE-10 conditions that are **active** or **resolved**. The professional loads each problem by hand, as an explicit clinical act. The diagnoses of a completed encounter do **not** become problems by themselves (see [Encounter diagnoses](encounter-diagnosis.md)).

A problem uses the same practice catalog as the encounter diagnoses (`apps/api/src/modules/encounters/diagnosis-catalog.ts`), which is a subset of frequent primary-care codes, not the whole classification.

The patient also has a G0-G3 risk derived from the active problems (see [Risk](#risk)). The active problems that match a GES guarantee are marked (see [GES](#ges)).

Out of scope: the official MINSAL stratification, the full GES list, REM, automatic problems from encounter diagnoses, editing the code or the start day of a problem, reactivating a resolved problem and deleting a problem.

## What the database guarantees

The table `HealthProblem` holds `patientId`, `code` or `text`, `status` (`ACTIVE` or `RESOLVED`), `startedOn` and `resolvedOn` (calendar days), who recorded it (`recordedById`, `recordedAt`) and who resolved it (`resolvedById`). It is a new table: no existing table or row changes.

- only a simulated patient can own a problem: the composite key `(patientId, patientSimulated)` points at `Patient(id, isSimulated)` and `HealthProblem_patientSimulated_check` requires `patientSimulated = true`, as `HealthControlRecord` does;
- each row has a code or a `text`, never both (`HealthProblem_written_check`);
- the code has the CIE-10 shape (a letter, two digits, optionally a dot and one or two digits: `I10`, `E11.9`), checked by `HealthProblem_code_check`;
- a problem is `ACTIVE` exactly when it has no resolution: `resolvedOn` and `resolvedById` are both null, and both are set when it is `RESOLVED` (`HealthProblem_resolution_check`);
- a problem is not resolved before it started (`HealthProblem_resolvedOn_check`; the same day is allowed);
- at most one `ACTIVE` problem per patient and code (`HealthProblem_one_active_key`, a partial unique index that Prisma cannot declare in `schema.prisma`). Resolved problems of the same code may repeat: they are the history;
- a patient, or a user, with a problem cannot be deleted (`Restrict`).

The checks are pinned against a real PostgreSQL 15 by `health-problem.db.spec.ts` (opt-in like the other real-database specs): removing any one of the constraints above makes it fail.

## Adding a problem

`POST /patients/:patientId/problems` takes `{ "code": "E11.9", "startedOn": "2026-03-01" }`, or a `text` in place of the `code` for a diagnosis the catalog does not have (`docs/encounter-diagnosis.md`), and answers 201 with the problem. The same holds for the `problems` a patient is created with. A written one has `code: null`, is unique among the active ones by its text in any case (`HealthProblem_one_active_written_key`), and counts for neither GES nor the risk.

- `code` must be in the catalog (the same one as the encounter diagnoses, case and spelling exact). `startedOn` is optional: a real `YYYY-MM-DD` day, today on a Chile clock (America/Santiago) when it is left out, **not in the future** and **not before the day the patient was born** (an assumption). `null`, a number, a day with a time or an impossible day (`2026-02-30`) is a 400.
- Every wrong field is named in one 400 `VALIDATION_FAILED` (`code`, `startedOn`), before anything is read or written. Any other key (`status`, `recordedById`) is a 400 too: the author is always the account of the session.
- A problem already **active** for that code answers 409 `PROBLEM_ALREADY_ACTIVE`. The database decides it, so two adds that race leave one problem and refuse the rest. A **resolved** problem of the same code does not block a new one: it becomes history.
- A missing or real patient answers 404 `PATIENT_NOT_FOUND`; a **passive** patient answers 409 `PATIENT_PASSIVE`. The write is one transaction that share-locks the patient row first, like every write of the patient, so a passivation in flight is waited for and then seen.

## Resolving a problem

`POST /patients/:patientId/problems/:problemId/resolve` takes `{ "resolvedOn": "2026-04-01" }` (or `{}`) and answers 200 with the problem, now `RESOLVED`. Like every `POST`, it must be sent as JSON.

- `resolvedOn` defaults to today on a Chile clock, is a real day, is **not in the future** and is **not before `startedOn`** (the same day is fine), else 400 `VALIDATION_FAILED` naming `resolvedOn`.
- A problem already resolved answers 409 `PROBLEM_ALREADY_RESOLVED` and is left as it was; an unknown problem, or one of another patient, answers 404 `PROBLEM_NOT_FOUND`. The transaction share-locks the patient and then locks the problem row (`FOR UPDATE`), so two resolutions of one problem run one after the other: one 200, the rest 409.
- The patient errors (404 `PATIENT_NOT_FOUND`, 409 `PATIENT_PASSIVE`) come before the problem is looked up.
- There is no edit and no delete: a mistake is resolved and added again, and the history keeps both.

## Reading the list

`GET /patients/:patientId/problems?page=` answers `{ "data": [...], "meta": { "total", "page", "pageSize": 50 } }`; each item is `{ "id", "code", "name", "status", "startedOn", "resolvedOn" }` with the days as `YYYY-MM-DD` (`resolvedOn` is `null` while active) and the name from the catalog (empty if a stored code left the catalog).

- The **active** problems come first, the latest start first; then the **resolved** ones, the latest resolution first (ties: the later start, then the id).
- An active code is unique per patient. Active problems come first, so the first page holds up to 50 of them; a patient with more is not expected.
- A passive patient can still be read. A missing or real patient answers 404 `PATIENT_NOT_FOUND`. `page` follows the rules of every other list (a whole number from 1; anything else, or another parameter, is a 400).
- All three routes are for the clinical roles (`ADMIN`, `INSTRUCTOR`, `STUDENT`) and answer 401 without a session.

## In the app

The patient sheet has a **Patologías** block after the background: the active problems (code, name, "Desde dd-mm-aaaa") and, under "Resueltas", the history ("Desde … · resuelto el …"). The text is in Spanish.

- **Agregar patología** opens a form: a search of the diagnosis catalog (the same search as the encounter form: by code or name, accents ignored, with the matches listed while it is typed, and the option to add what was typed as it is written), and an optional start day (a date field limited to today and the day of birth; empty means today). The form asks for a diagnosis before sending and says why a day is refused.
- **Resolver** on an active problem opens a small form with an optional resolution day (empty means today, never before the start); **Confirmar resolución** sends it. The problem moves to "Resueltas".
- A failed write says why: the patient is passive, the problem is already active or already resolved, or nothing could be confirmed (look at the list before trying again).
- Above the list, one line shows the **risk** ([Risk](#risk)): `Riesgo G0 · Sin condiciones crónicas activas`, or the level, how many active chronic conditions it comes from and their names (`Riesgo G2 · 2 condiciones crónicas activas: …`; from three it says `3 o más`). It is shown for a passive patient too, and it refreshes by itself when a problem is added or resolved. A failed read shows `No se pudo cargar el riesgo.`
- A **passive** patient shows the block read-only: no button to add or resolve. The sheet already says so at the top.
- The list is one page of 50 like the other blocks, with the same pager.

## Risk

`GET /patients/:patientId/risk` answers `{ "data": { "level", "conditions" } }`: the **risk G0 to G3** of the patient, computed when it is read from its **active** problems. Nothing is stored: there is no column and no migration, and resolving or adding a problem changes the answer on the next read.

**ASSUMPTION.** The rule is a simplified practice rule, **not** the official MINSAL stratification (its criteria are not in this repository, and neither are age, sex or other factors). It counts the active problems whose code is one of the **chronic conditions** of the catalog and gives one level per condition:

| Active chronic conditions | Level |
| ------------------------- | ----- |
| 0                         | `G0`  |
| 1                         | `G1`  |
| 2                         | `G2`  |
| 3 or more                 | `G3`  |

The chronic conditions are also an assumption, a practice choice (`CHRONIC_CATEGORIES` in `apps/api/src/modules/health-problems/patient-risk.ts`). Each is a CIE-10 category, so every variant counts: `E03` hypothyroidism, `E11` type 2 diabetes, `E66` obesity, `E78` hyperlipidaemia (not `E78.6`, `E78.8` nor `E78.9`), `F32` depressive episode, `I10` hypertension, `I25` chronic ischaemic heart disease, `I50` heart failure, `J44` COPD and `J45` asthma. Two codes of one condition count once. Other categories, such as type 1 diabetes or recurrent depression, do **not** count: adding one is a clinical decision. Acute, symptom and preventive codes (for example `J06.9` or `Z00.0`) never count, nor does a resolved problem.

`conditions` lists the counted problems as `{ "code", "name" }`, ordered by code. Only the clinical roles can read it; an unknown or real patient answers 404 `PATIENT_NOT_FOUND`, a malformed id 400, and a **passive** patient can be read. The read takes no lock, so a passivation in flight never holds it back. No existing answer changed: `GET /patients/:id` does not carry the level.

## GES

`GET /patients/:patientId/ges` answers `{ "data": { "guarantees": [{ "code", "name", "gesProblem" }] } }`: the **GES** (_Garantías Explícitas en Salud_) problems that the **active** problems of the patient match, computed when it is read. Nothing is stored, and resolving or adding a problem changes the answer on the next read. A resolved problem never carries a guarantee. `name` is the diagnosis and `gesProblem` the GES problem it matches; the list is ordered by code.

**ASSUMPTION.** The mapping is a practice subset, **not** the official list of GES problems (87 after the decree of September 2022, 90 in a more recent report), and it carries no GES numbers. The names paraphrase the decree and must be checked against the current one before any real use. Only what the sources found confirm is mapped (`GES_PROBLEMS` in `apps/api/src/modules/health-problems/ges.ts`):

| Code  | GES problem                                                                           | From age         |
| ----- | ------------------------------------------------------------------------------------- | ---------------- |
| `I10` | Hipertensión arterial primaria o esencial en personas de 15 años y más                | 15               |
| `E11` | Diabetes mellitus tipo 2                                                              | no limit modeled |
| `F32` | Depresión en personas de 15 años y más                                                | 15               |
| `E03` | Hipotiroidismo en personas de 15 años y más                                           | 15               |
| `J18` | Neumonía adquirida en la comunidad de manejo ambulatorio en personas de 65 años y más | 65               |

Asthma (`J45`) and COPD (`J44`) are **not** mapped: their criteria (severity and age) could not be confirmed. Each row is a CIE-10 category, so every variant of it has the guarantee (`E11.2` too). Every other code has no guarantee. The pneumonia assumes outpatient care, since the practice is primary care. Sources consulted: the GES decrees of the Biblioteca del Congreso Nacional (for example [Decreto 22 de 2019](https://www.bcn.cl/leychile/Navegar?idNorma=1135882) and [Decreto 29 de 2026](https://www.bcn.cl/leychile/navegar?idNorma=1220430)) and the [Listado de Prestaciones Específico](https://diprece.minsal.cl/wrdprss_minsal/wp-content/uploads/2018/03/Lep_incluye-Decreto-8-de-2018.pdf) of the Ministerio de Salud.

The age is the full years of the patient **today on a Chile clock**, counted from the date of birth. Not modeled: the guaranteed times and deadlines, a suspicion versus a confirmed diagnosis, financial protection and the coverage by insurance (FONASA, ISAPRE).

Only the clinical roles can read it; an unknown or real patient answers 404 `PATIENT_NOT_FOUND`, a malformed id 400, and a **passive** patient can be read. The read takes no lock, so a passivation in flight never holds it back. No existing answer changed: the problem list does not carry the guarantee. On the patient sheet every **active** problem that has a guarantee shows a `GES` mark and the line `Garantía GES: <GES problem>`; a resolved problem and a problem with no guarantee show nothing, and a passive sheet shows it too. The guarantees are read with their own query under the problems, so adding or resolving a problem refreshes them.

## How it is proven

Besides the unit, HTTP and real PostgreSQL specs, the real-browser suite (`node apps/api/scripts/verify-odontogram-postgres.cjs --suite=simulation-real`, which needs the API and the static frontend built) walks the whole flow on a patient against the real API and PostgreSQL 15: the form asks for a diagnosis; a future day and a day before the birth are refused before anything is sent; a problem is added with a chosen day and another with none (today in Chile); the same code again is refused while active; a resolution before the start is refused and an empty day resolves it today; the resolved problem moves to the history; a form left open while the patient is passivated is refused and stores nothing; the passive sheet shows the problems with no button to add or resolve; reactivating gives the buttons back. The risk line follows each step: G0 with no problems, G1 after the first chronic one, G2 after the second, G1 again after resolving one (a resolved problem does not count), also on the passive sheet. The GES mark follows too: none with no problems, the hypertension and the type 2 diabetes guarantees after each is added, only the diabetes one after the hypertension is resolved, and the diabetes one on the passive sheet. The age limits (15 and 65 years, on the birthday) are proven against the API and PostgreSQL (`health-problems-http.db.spec.ts`), since the practice patient of the browser is an adult. That an acute code adds nothing is proven against the API and PostgreSQL (`health-problems-http.db.spec.ts`), not in the browser. The runner then reads the rows back in SQL: exactly two problems, the resolved one with its author and both days, the active one with none of the resolution fields.

The [practice patients](practice-patients.md) come with the active problems of their story; every other one is loaded by hand, like in a real record.

## Rolling back

The migration `20261220180000_health_problem` only adds a type and a table. Once a service that does not use them is live, undo it with a new forward migration (`DROP TABLE "HealthProblem"; DROP TYPE "HealthProblemStatus";`), which loses every recorded problem. Dropping the table by hand leaves the migration recorded as applied, so a later `prisma migrate deploy` does not recreate it, and `prisma migrate resolve --rolled-back` refuses a migration that did not fail. Do not edit the applied `migration.sql`: its checksum is recorded.
