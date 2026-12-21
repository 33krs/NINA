# Patient gestational age and corrected age

A newborn's gestational age at birth decides whether they were premature, and a premature infant's development is read against their _corrected_ age. NINA records the gestational age with two fields.

| Field                     | Values                                           |
| ------------------------- | ------------------------------------------------ |
| `gestationalWeeksAtBirth` | Integer, `22` to `44`: completed weeks           |
| `gestationalDaysAtBirth`  | Integer, `0` to `6`: days beyond completed weeks |

**Assumption:** prematurity is less than 37 completed weeks, the usual clinical convention (the Norma Técnica N° 218 uses the same). How long the corrected age is shown is not an assumption: it follows the official table below, and the few cases that table leaves open are listed there.

## Rules

- **Both fields are optional on `POST /patients`, and travel together.** One without the other answers 400 `VALIDATION_FAILED` with one detail on the missing field. Out-of-range, non-integer or `null` values answer 400.
- **They can be changed** with `PATCH /patients/:id`, never cleared: `null` is refused. An edit that does not mention them leaves them as they are. A passive patient answers 409 `PATIENT_PASSIVE`, like every other edit (docs/patient-status.md).
- **Patients created before this change** have no gestational age recorded (`null` in both fields). The application shows them as "Sin registrar".
- **Premature is derived, never stored:** `gestationalWeeksAtBirth < 37`.

## Corrected age

`corrected age = chronological age - (40 weeks - gestational age)`, shown in months and days, only for a premature patient and only until the correction ends. It is a display on the patient sheet; no schedule, control or RNI payload uses it.

**How long it is corrected** follows Tabla III-12 of the Norma Técnica N° 218 for the supervision of children from 0 to 9 years (Minsal, Decreto Exento 55 of 2021; the 2022 rectification and the 2024 modification do not touch it). The class depends on the gestational age **and the [birth weight](patient-birth-weight.md)**:

| Class                 | Criterion (a premature patient)     | Corrected until         |
| --------------------- | ----------------------------------- | ----------------------- |
| Very low birth weight | under 32 weeks **or** under 1500 g  | 24 months corrected age |
| Moderate premature    | 32 to 33+6 weeks and 1500 g or more | 12 months corrected age |
| Late premature        | 34 to 36+6 weeks and 1500 g or more | 6 months corrected age  |

The end is measured in **corrected** age, not in chronological age: "Cumplida la edad corregida máxima, los CSI se realizan de acuerdo a la edad cronológica del niño o niña". The row disappears the day the corrected age reaches 24, 12 or 6 months, so a baby born at 30 weeks (70 days early) is still corrected until about two months after turning two. The class is derived, never stored.

**Assumptions** where the table is silent or inconsistent:

- **No birth weight recorded:** the weeks decide alone (under 32: 24 months; 32 to 33+6: 12; 34 to 36+6: 6). The weight can only move a patient to the 24-month class.
- **Exactly 1500 g** is not "muy bajo peso" (the table says "menor de 1.500 g" and Tabla III-11 "≥ de 1.500 g" for moderate and late). Tabla III-12 writes "> 1500 g" for moderate, which would leave 1500 g in no class.
- **A patient born at term** (37 weeks or more) has no corrected age even under 1500 g: the norm corrects the age of "niños y niñas de pretérmino".

Other rules:

- **Today** is the calendar day in Chile (America/Santiago), whatever the zone of the browser, so the label and the end of the correction change at midnight in Chile.
- **Months** end on the same day of the month as the corrected birth, or on the last day of a shorter month: after a corrected birth on January 31, March 30 reads "1 mes y 30 días" and March 31 "2 meses y 0 días".
- **A missing gestational age**, whether null or absent from the data, reads "Sin registrar" and shows no corrected age.

## In the application

- **The create form** has an optional "Edad gestacional al nacer" group with "Semanas de gestación" and "Días de gestación". Both blank sends nothing; one without the other asks for the missing one.
- **The patient sheet** shows an "Edad gestacional" row: "32+4 semanas, prematuro", "40+2 semanas", or "Sin registrar". A premature patient also gets an "Edad corregida" row while the correction lasts (24, 12 or 6 months by class), such as "3 meses y 5 días"; before the due date it reads "Aún antes de la fecha probable de parto".
- **The seed** gives a gestational age to half of the simulated patients by position, so every other seeded value stays as before. **Assumption:** the mix, two in twelve premature. Most seeded patients are adults, so almost none shows a corrected age: with the default options only a few of the youngest do, and the two premature positions (32+4 weeks at 1850 g, moderate; 36+6 weeks at 2400 g, late) are corrected for 12 and 6 months only.

**Not modeled:** pediatric controls, and any change to the RNI payload. The [birth weight](patient-birth-weight.md) is recorded apart and takes part in one rule only, the class of the correction above; the two are not cross-checked for plausibility (a weight that does not fit the weeks is not flagged). The other activities of Tabla III-13 that go by corrected or chronological age are not modeled either. The corrected age is not used for vaccination either: a premature infant is vaccinated at the chronological age, and the [vaccination schedule](vaccination-schedule.md) counts from birth.

## Storage

**`Patient_gestationalAge_check`** enforces in the database that both fields are null or both are set, with weeks 22-44 and days 0-6.

The migration `20261219180000_patient_gestational_age` changes no existing row: both columns are nullable and start empty.
