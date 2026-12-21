# Patient birth weight

A newborn's weight at birth is one of the first facts of a pediatric record: it tells a low-weight or a large baby from one of usual weight. NINA records it with one optional field.

| Field              | Values                                         |
| ------------------ | ---------------------------------------------- |
| `birthWeightGrams` | Integer, `200` to `7000`: whole grams at birth |

**Assumptions:** the accepted range, 200 to 7000 g, is a sanity bound chosen for the exercise (the sources consulted give no official one). Low (under 2500 g) and very low (under 1500 g) are the cutoffs of Tabla III-9 of the Norma Técnica N° 218 (Minsal, 2021); macrosomia from 4000 g is the generic definition, which that norm does not give. Its "extremo bajo peso" class (under 1000 g) is not shown.

## Rules

- **It is optional on `POST /patients`.** A missing field stores `null`. Out-of-range, non-integer, string or `null` values answer 400 `VALIDATION_FAILED` with details on `birthWeightGrams` (one per rule the value breaks).
- **It can be changed** with `PATCH /patients/:id`, never cleared: `null` is refused. An edit that does not mention it leaves it as it is. A passive patient answers 409 `PATIENT_PASSIVE`, like every other edit (docs/patient-status.md).
- **Patients created before this change** have no birth weight recorded (`null`).
- **It is independent of the gestational age.** The two are not cross-checked: a weight that is large or small for the gestational age is not flagged. The only rule that uses both is the length of the [corrected age](patient-gestational-age.md): under 1500 g is always the 24-month class.
- **The class is derived, never stored.** No API field carries it: the application computes it from the grams.

## Classes

| Grams         | Class      | Sheet suffix      |
| ------------- | ---------- | ----------------- |
| under 1500    | very low   | `, muy bajo peso` |
| 1500 to 2499  | low        | `, bajo peso`     |
| 2500 to 3999  | usual      | none              |
| 4000 and over | macrosomia | `, macrosomía`    |

Very low and low are the "muy bajo peso" (under 1500 g) and "bajo peso" (under 2500 g) at birth of the Norma Técnica N° 218 (Tabla III-9); macrosomia is 4000 g or more. **Assumption:** the macrosomia cutoff is the generic definition, not a Minsal one.

## In the application

- **The create form** has an optional "Peso al nacer en gramos (opcional)" field, next to the gestational age. Blank sends nothing; otherwise it takes whole grams from 200 to 7000, and every value the API refuses is refused before sending.
- **The patient sheet** shows a "Peso al nacer" row: "3250 g", "2350 g, bajo peso", "1200 g, muy bajo peso", "4300 g, macrosomía", or "Sin registrar".
- **There is no edit form** for any patient field yet, so changing a birth weight is possible only through the API.
- **The seed** records a birth weight for three quarters of the simulated patients, by position (like the previsión and the gestational age), so every other seeded value stays as before. **Assumption:** the mix. The weight follows the gestational age of the same position: both premature patients weigh under 2500 g, and one term patient is above 4000 g (macrosomia). Most seeded patients are adults, so the weight is a record of their birth, not a sign of anything current.

**Not modeled:** the weight for gestational age (small or large for dates), pediatric controls, growth curves, and any change to the RNI payload. The vaccination calendar uses the weight in one place only: the BCG is deferred for a newborn under 2000 g ([vaccination schedule](vaccination-schedule.md)); the hepatitis B at birth depends on the medical state, not on the weight alone. The calendar of health controls for children (Norma Técnica N° 218, 2021) is not built yet.

## Storage

**`Patient_birthWeight_check`** enforces in the database that the weight is null or between 200 and 7000.

The migration `20261221120000_patient_birth_weight` changes no existing row: the column is nullable and starts empty. Rolling it back loses every recorded birth weight (the statements are in the migration).
