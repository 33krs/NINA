# Health controls

Health controls are NINA's version of the RAYEN clinical forms ("Formularios Clínicos"): one engine for every control, instead of one screen per control.

- **Definitions live in code**, under `apps/api/src/modules/health-controls/definitions/`, and are versioned. Adding a control, or a new version of one, means adding a definition file and its tests. No migration is needed.
- **Records live in one table**, `HealthControlRecord`. A record holds the answers given to one version of a definition. The API validates the answers against that version before storing them.

## Field types

They follow chapter 7 of the RAYEN Box manual.

| Type | Answer | Rules |
|---|---|---|
| `date` | `"YYYY-MM-DD"` | must be a real calendar day |
| `boolean` | `true` / `false` | yes or no |
| `number` | number | inside `min`–`max`, at most `decimals` decimals; `unit` is shown |
| `select` | one option `value` | must be one of the options |
| `multiselect` | list of option values | options only, no repeats |
| `text` | string | trimmed, at most `maxLength` characters |

A field may be `required`. An optional answer that is missing, `null`, empty text or an empty list is dropped before storing.

A definition may have a **score**. A function computes it from the answers, and result bands (`min`, `code`, `label`) interpret it. The API derives the score and its result every time a record is read, using the record's own definition version. They are never stored.

## Who is offered a control

A control is offered according to:

- **Age:** the patient's age in full years, between `minAgeYears` and `maxAgeYears` (both inclusive).
- **Sex:** a definition may list `sexes`; it is then offered only to patients of those sexes. A patient without a registered sex (created before sex was recorded, `docs/patient-identification.md`) is offered only controls without `sexes`.

New records always use the latest version of a control. A definition may be `retired`: it is no longer offered nor accepted, and stays in the code so that its records can be read.

RAYEN also filters by the professional's instrument. NINA has no instruments, so that filter is a known gap.

## Rules across the answers

A field rule looks at one answer. A definition may add a `check` for what needs more than that: it receives the validated answers, the patient's date of birth and today (the calendar day in Chile), and returns the violations, each naming its field as `answers.<key>`. It runs once every answer passed its own rules and the control is offered to the patient, and its violations are a 400 `VALIDATION_FAILED` like the others. It never reaches a client: the available controls leave it out, as they leave out the score function. The general control has none.

## Endpoints

All of them require a clinical role (`ADMIN`, `INSTRUCTOR`, `STUDENT`) and work on simulated patients only. A real or missing patient answers 404 `PATIENT_NOT_FOUND`.

- `GET /patients/:patientId/health-controls/available` returns the controls this patient is offered today. Each one comes with its fields, options and score bands, everything a client needs to render the form.
- `GET /patients/:patientId/health-controls?page=N` returns the patient's records, newest first, 20 per page. Each record carries its `title`, the `fields` of the version it was answered with, and its derived `score`, so it can be read whatever the patient is offered today.
- `POST /patients/:patientId/health-controls` with `{ definitionId, encounterId?, answers }` stores a record and returns it with its score. Possible errors:
  - 400 `VALIDATION_FAILED`, with one detail per problem:
    - `definitionId`: the control is unknown or not offered to this patient.
    - `answers.<key>`: an answer is invalid, missing while required, or not a field of the control.
  - 404 `ENCOUNTER_NOT_FOUND`: the encounter does not belong to this patient.
  - 409 `ENCOUNTER_COMPLETED`: the encounter is completed. The encounter row is held `FOR SHARE` while the record is stored, so a completion running at the same time waits for the save to finish.

Records are only added. There is no edit and no delete; a correction is a new record.

## Storage

`HealthControlRecord` has the patient, an optional encounter, who recorded it and when, `definitionId`, `definitionVersion` and `answers` (JSONB). The database enforces three things:

- A record can only belong to a simulated patient. This works the same way as for vital signs: a composite foreign key `(patientId, patientSimulated)` plus a `CHECK ("patientSimulated" = true)`.
- `answers` must be a JSON object.
- `definitionVersion` must be positive.

## The general control

`general-control` (version 2, any age) records a health control in two answers, both required:

- `performedBy`: who carried it out, one of `PHYSICIAN`, `NURSE`, `MIDWIFE`, `TECHNICIAN` or `OTHER`. The account that recorded it is kept apart, in `recordedById`.
- `observations`: the general information, the one free text of the control, up to 10 000 characters. Version 1 called it observations and took 2000.

The application offers it wherever a control is recorded by hand. The supervision control is recorded only from its calendar.

Wherever a control is filled in, the application shows beside it the general record of the patient, read-only: its [background](patient-background.md) and its active [problems](health-problems.md). Nothing of it is copied into the control.

## The practice control (retired)

`practice-adult` (version 1) came first and is **retired**: `general-control` took its place. Its records are still shown with their labels and score. **It was an assumption, not a clinical instrument.** Its questions and score were chosen to exercise every field type, and no clinical decision may rest on them.

- **Questions:**
  - smoking (yes/no)
  - physical activity (choice)
  - symptoms in the last month (multiple choice)
  - waist circumference (cm)
  - next control (date)
  - notes (text)
- **Score:**
  - 2 for smoking.
  - 2 for no physical activity, 1 for occasional.
  - 1 per symptom.
  - Result bands: 0–1 low, 2–3 moderate, 4 or more high, all labelled "(práctica)".

It asks for no vital sign. Weight, height, blood pressure and the rest are recorded once, as vital signs readings (`docs/vital-signs.md`).

The official instruments (EMPA, EFAM) are out until their official content is provided. The RAYEN manuals name them but do not include their questions or scoring.

## The supervision control

`supervision-control` (version 2, from birth to 9 full years) records which control of the [health supervision calendar](supervision-calendar.md) was done and the day it was done: the `control` (one of the 19 codes of the calendar, with its names), `performedOn` (required) and `notes`, the general information, up to 10 000 characters (version 1 called it observations and took 1000). It has no score. Its `check` refuses a day in the future and a day outside the periods of the chosen control. The calendar reads these records to say which controls are done.
