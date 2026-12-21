# Patient gestational age and corrected age

A newborn's gestational age at birth decides whether they were premature, and a premature infant's development is read against their _corrected_ age. NINA records the gestational age with two fields.

| Field                     | Values                                           |
| ------------------------- | ------------------------------------------------ |
| `gestationalWeeksAtBirth` | Integer, `22` to `44`: completed weeks           |
| `gestationalDaysAtBirth`  | Integer, `0` to `6`: days beyond completed weeks |

**Assumptions:** prematurity is less than 37 completed weeks, and the corrected age is shown until 24 months of chronological age. Both follow the usual clinical convention; the RAYEN manuals consulted do not state them.

## Rules

- **Both fields are optional on `POST /patients`, and travel together.** One without the other answers 400 `VALIDATION_FAILED` with one detail on the missing field. Out-of-range, non-integer or `null` values answer 400.
- **They can be changed** with `PATCH /patients/:id`, never cleared: `null` is refused. An edit that does not mention them leaves them as they are. A passive patient answers 409 `PATIENT_PASSIVE`, like every other edit (docs/patient-status.md).
- **Patients created before this change** have no gestational age recorded (`null` in both fields). The application shows them as "Sin registrar".
- **Premature is derived, never stored:** `gestationalWeeksAtBirth < 37`.

## Corrected age

`corrected age = chronological age - (40 weeks - gestational age)`, shown in months and days, only for a premature patient younger than 24 months of chronological age. It is a display on the patient sheet; no schedule, control or RNI payload uses it.

- **Today** is the calendar day in Chile (America/Santiago), whatever the zone of the browser, so the label and the 24-month end change at midnight in Chile.
- **Months** end on the same day of the month as the corrected birth, or on the last day of a shorter month: after a corrected birth on January 31, March 30 reads "1 mes y 30 días" and March 31 "2 meses y 0 días".
- **A missing gestational age**, whether null or absent from the data, reads "Sin registrar" and shows no corrected age.

## In the application

- **The create form** has an optional "Edad gestacional al nacer" group with "Semanas de gestación" and "Días de gestación". Both blank sends nothing; one without the other asks for the missing one.
- **The patient sheet** shows an "Edad gestacional" row: "32+4 semanas, prematuro", "40+2 semanas", or "Sin registrar". A premature patient under 24 months also gets an "Edad corregida" row, such as "3 meses y 5 días"; before the due date it reads "Aún antes de la fecha probable de parto".
- **The seed** gives a gestational age to half of the simulated patients by position, so every other seeded value stays as before. **Assumption:** the mix, two in twelve premature. Most seeded patients are adults, so almost none shows a corrected age: with the default options only a few of the youngest do.

**Not modeled:** pediatric controls, and any change to the RNI payload. The [birth weight](patient-birth-weight.md) is recorded apart, and the two are not cross-checked. The corrected age is not used for vaccination either: a premature infant is vaccinated at the chronological age, and the [vaccination schedule](vaccination-schedule.md) counts from birth.

## Storage

**`Patient_gestationalAge_check`** enforces in the database that both fields are null or both are set, with weeks 22-44 and days 0-6.

The migration `20261219180000_patient_gestational_age` changes no existing row: both columns are nullable and start empty.
